import {beforeEach, describe, expect, it, vi} from "vitest";
import Experience, {AWARD_XP_SETTING, EXPERIENCE_FLAG} from "../../src/domain/experience.js";
import {MODULE_ID} from "../../src/core/constants.js";

/**
 * L'expérience des créatures vaincues se joue en deux temps : une cagnotte
 * alimentée à chaque chute, un partage à la fin du combat. Ce qui est tenu ici :
 * la cagnotte ne compte que les victoires, ne compte personne deux fois, ne perd
 * rien quand deux créatures tombent ensemble, et le partage passe par
 * l'application du système plutôt que par une écriture maison.
 */
describe("Experience", () => {

    let combat;

    /**
     * Un acteur de combat minimal.
     *
     * @param {object} [options]           - Les traits de l'acteur.
     * @param {string} [options.type]      - Son type (`npc`, `character`).
     * @param {number} [options.hp]        - Ses points de vie.
     * @param {number} [options.xp]        - L'expérience de son facteur de puissance, null si elle n'est pas chiffrée.
     * @param {string} [options.uuid]      - Son identité dans la cagnotte.
     * @param {string} [options.summoner]  - L'identifiant de son invocateur, s'il est un sbire.
     *
     * @returns {object} L'acteur simulé.
     */
    function makeActor({type = "npc", hp = 0, xp = 50, uuid = "Scene.s.Token.t.Actor.a", summoner = null} = {}) {
        return {
            type,
            uuid,
            name: `acteur ${uuid}`,
            system: {attributes: {hp: {value: hp}}, details: {xp: xp == null ? {} : {value: xp}}},
            flags: summoner ? {"fq-card-engine": {summonerId: summoner}} : {}
        };
    }

    /**
     * Un combat simulé, dont `setFlag` écrit vraiment dans les drapeaux lus par la
     * cagnotte — c'est le va-et-vient entre les deux que ces tests éprouvent.
     *
     * @param {object[]} [actors] - Les acteurs des combattants.
     * @param {number}   [delay]  - Le temps que met une écriture à revenir, en ms.
     *
     * @returns {object} Le combat simulé.
     */
    function makeCombat(actors = [], delay = 0) {
        return {
            flags: {},
            combatants: actors.map(actor => ({actor})),
            setFlag: vi.fn(async function (scope, key, value) {
                if (delay > 0) {
                    await new Promise(resolve => setTimeout(resolve, delay));
                }
                this.flags[scope] = {...this.flags[scope], [key]: value};
            })
        };
    }

    beforeEach(() => {
        vi.clearAllMocks();
        game.settings.get = vi.fn((namespace, key) => namespace === MODULE_ID && key === AWARD_XP_SETTING);
        globalThis.dnd5e = {
            applications: {
                Award: {awardXP: vi.fn(async () => undefined), displayAwardMessages: vi.fn()}
            }
        };
        combat = makeCombat();
        game.combat = combat;
    });

    describe("xpOf", () => {
        it("rend l'expérience du facteur de puissance d'une créature", () => {
            expect(Experience.xpOf(makeActor({xp: 1800}))).toBe(1800);
        });

        it("ne compte pas un personnage joueur : sa mort n'est pas une victoire", () => {
            expect(Experience.xpOf(makeActor({type: "character", xp: 1800}))).toBe(0);
        });

        it("ne compte pas un sbire invoqué : l'allié qui se dissipe non plus", () => {
            expect(Experience.xpOf(makeActor({summoner: "acteur-invocateur"}))).toBe(0);
        });

        it("ne compte pas une créature dont l'expérience n'est pas chiffrée", () => {
            // Un véhicule, notamment : le système ne lui dérive aucune expérience.
            expect(Experience.xpOf(makeActor({xp: null}))).toBe(0);
            expect(Experience.xpOf(makeActor({xp: 0}))).toBe(0);
        });
    });

    describe("isAwardable", () => {
        it("ne retient que la créature à terre", () => {
            expect(Experience.isAwardable(makeActor({hp: 0}))).toBe(true);
            expect(Experience.isAwardable(makeActor({hp: 3}))).toBe(false);
        });

        it("ne retient pas un personnage à terre, qui n'a pas à se rapporter lui-même", () => {
            expect(Experience.isAwardable(makeActor({type: "character", hp: 0}))).toBe(false);
        });
    });

    describe("collect", () => {
        it("verse l'expérience de la créature à la cagnotte du combat", async () => {
            await Experience.collect(makeActor({xp: 450}), combat);

            expect(Experience.pouchOf(combat)).toEqual({
                pool: 450, counted: ["Scene.s.Token.t.Actor.a"]
            });
            expect(combat.setFlag).toHaveBeenCalledWith(MODULE_ID, EXPERIENCE_FLAG, expect.any(Object));
        });

        it("cumule les chutes successives", async () => {
            await Experience.collect(makeActor({xp: 100, uuid: "Token.1"}), combat);
            await Experience.collect(makeActor({xp: 25, uuid: "Token.2"}), combat);

            expect(Experience.pouchOf(combat).pool).toBe(125);
        });

        it("ne compte pas deux fois la même créature", async () => {
            // Les dégâts qui s'acharnent sur un cadavre repassent par le même hook,
            // et un monstre soigné puis réabattu reste une seule victoire.
            const actor = makeActor({xp: 100});
            await Experience.collect(actor, combat);
            await Experience.collect(actor, combat);

            expect(Experience.pouchOf(combat).pool).toBe(100);
            expect(combat.setFlag).toHaveBeenCalledTimes(1);
        });

        it("ne perd rien quand deux créatures tombent du même coup", async () => {
            // Le vrai motif de la file d'écritures : une zone qui abat deux gobelins
            // appelle `collect` deux fois sans attendre, et deux
            // lectures-modifications-écritures concurrentes du même drapeau
            // n'auraient gardé que la seconde.
            const slow = makeCombat([], 10);

            await Promise.all([
                Experience.collect(makeActor({xp: 100, uuid: "Token.1"}), slow),
                Experience.collect(makeActor({xp: 50, uuid: "Token.2"}), slow)
            ]);

            expect(Experience.pouchOf(slow).pool).toBe(150);
        });

        it("ne tente rien hors d'un combat", async () => {
            // Le hook appelle `collect(actor)` sans combat : une créature abattue
            // hors du tracker ne verse à aucune cagnotte.
            game.combat = null;

            await expect(Experience.collect(makeActor())).resolves.toBe(false);
        });

        it("journalise l'échec d'une écriture sans le propager", async () => {
            // Une cagnotte perdue ne doit pas emporter la résolution de la chute.
            const broken = makeCombat();
            broken.setFlag = vi.fn(async () => {
                throw new Error("drapeau refusé");
            });

            await expect(Experience.collect(makeActor(), broken)).resolves.toBe(false);
        });
    });

    describe("destinations", () => {
        it("ne retient que les personnages du combat, chacun une fois", () => {
            const hero = makeActor({type: "character", uuid: "Actor.hero"});
            const combatants = makeCombat([hero, hero, makeActor({uuid: "Actor.gobelin"})]);

            expect(Experience.destinations(combatants)).toEqual([hero]);
        });

        it("rend une liste vide pour un combat sans combattant", () => {
            expect(Experience.destinations(undefined)).toEqual([]);
        });
    });

    describe("payout", () => {
        /**
         * Un combat peuplé d'un héros et d'une héroïne, cagnotte déjà remplie.
         *
         * @param {number} pool - Le total accumulé.
         *
         * @returns {object} Le combat simulé et ses personnages.
         */
        function makeEndedCombat(pool) {
            const heroes = [
                makeActor({type: "character", uuid: "Actor.hero"}),
                makeActor({type: "character", uuid: "Actor.heroine"})
            ];
            const ended = makeCombat(heroes);
            ended.flags[MODULE_ID] = {[EXPERIENCE_FLAG]: {pool, counted: ["Token.1"]}};
            return {ended, heroes};
        }

        it("confie le partage à l'application du système, pour les personnages du combat", async () => {
            const {ended, heroes} = makeEndedCombat(600);

            await expect(Experience.payout(ended)).resolves.toBe(true);

            expect(dnd5e.applications.Award.awardXP)
                .toHaveBeenCalledWith(600, heroes, {results: expect.any(Map)});
            expect(dnd5e.applications.Award.displayAwardMessages).toHaveBeenCalled();
        });

        it("ne verse rien quand la rencontre a été perdue", async () => {
            // Le groupe est anéanti : la cagnotte disparaît avec le combat, personne
            // n'ayant survécu pour toucher le butin des monstres abattus en chemin.
            // Avant ce refus, la fin de rencontre automatique supprimait le combat
            // avec toute la table encore dedans, à terre, et le système partageait
            // l'expérience entre des personnages hors-jeu.
            const {ended} = makeEndedCombat(600);

            await expect(Experience.payout(ended, {lost: true})).resolves.toBe(false);

            expect(dnd5e.applications.Award.awardXP).not.toHaveBeenCalled();
        });

        it("verse quand la fin du combat n'est pas une défaite", async () => {
            const {ended, heroes} = makeEndedCombat(600);

            await expect(Experience.payout(ended, {lost: false})).resolves.toBe(true);

            expect(dnd5e.applications.Award.awardXP)
                .toHaveBeenCalledWith(600, heroes, {results: expect.any(Map)});
        });

        it("ne verse rien quand la cagnotte est vide", async () => {
            const {ended} = makeEndedCombat(0);

            await expect(Experience.payout(ended)).resolves.toBe(false);
            expect(dnd5e.applications.Award.awardXP).not.toHaveBeenCalled();
        });

        it("ne verse rien quand aucun personnage ne figure au combat", async () => {
            const ended = makeCombat([makeActor()]);
            ended.flags[MODULE_ID] = {[EXPERIENCE_FLAG]: {pool: 600, counted: []}};

            await expect(Experience.payout(ended)).resolves.toBe(false);
            expect(dnd5e.applications.Award.awardXP).not.toHaveBeenCalled();
        });

        it("n'écrit rien sur le combat, qui vient d'être supprimé", async () => {
            const {ended} = makeEndedCombat(600);

            await Experience.payout(ended);

            expect(ended.setFlag).not.toHaveBeenCalled();
        });

        it("attend la dernière chute avant de partager", async () => {
            // La créature abattue juste avant que le MJ ne ferme le combat doit
            // figurer dans la cagnotte : l'écriture est encore en vol.
            const slow = makeCombat([makeActor({type: "character", uuid: "Actor.hero"})], 10);

            Experience.collect(makeActor({xp: 700, uuid: "Token.1"}), slow);
            await Experience.payout(slow);

            expect(dnd5e.applications.Award.awardXP)
                .toHaveBeenCalledWith(700, expect.any(Array), expect.any(Object));
        });

        it("ne casse pas si le système n'expose pas son application d'attribution", async () => {
            // Le module annonce dnd5e 6.x, mais une version future peut déplacer
            // l'application : mieux vaut un message dans la console qu'un combat
            // impossible à clore.
            globalThis.dnd5e = {};
            const {ended} = makeEndedCombat(600);

            await expect(Experience.payout(ended)).resolves.toBe(false);
        });
    });
});
