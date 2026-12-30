import {beforeEach, describe, expect, it, vi} from "vitest";
import Experience, {
    AWARD_XP_SETTING, EXPERIENCE_FLAG, XP_BONUS_SETTING, XP_MULTIPLIER_SETTING
} from "../../src/domain/experience.js";
import EncounterOutcome from "../../src/domain/encounter-outcome.js";
import {MODULE_ID} from "../../src/core/constants.js";

/**
 * L'expérience des créatures vaincues se joue en deux temps : une cagnotte
 * alimentée à chaque chute, un partage à la fin du combat. Ce qui est tenu ici :
 * la cagnotte ne compte que les victoires, ne compte personne deux fois, ne perd
 * rien quand deux créatures tombent ensemble — ni quand la dernière tombe et que
 * le combat se referme sur elle —, et le partage passe par l'application du
 * système plutôt que par une écriture maison, amplifié par le réglage du monde.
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

    /**
     * Règle l'amplificateur d'expérience du monde, le versement restant allumé.
     *
     * @param {*} value - Ce que le réglage rend.
     *
     * @returns {void}
     */
    function setMultiplier(value) {
        game.settings.get = vi.fn((namespace, key) => {
            if (namespace !== MODULE_ID) return undefined;
            return key === XP_MULTIPLIER_SETTING ? value : key === AWARD_XP_SETTING;
        });
    }

    /**
     * Règle le bonus par créature du monde, et son amplificateur s'il est donné,
     * le versement restant allumé.
     *
     * @param {*} bonus          - Ce que le réglage du bonus rend.
     * @param {*} [multiplier]   - Ce que le réglage de l'amplificateur rend.
     *
     * @returns {void}
     */
    function setBonus(bonus, multiplier) {
        game.settings.get = vi.fn((namespace, key) => {
            if (namespace !== MODULE_ID) return undefined;
            if (key === XP_BONUS_SETTING) return bonus;
            return key === XP_MULTIPLIER_SETTING ? multiplier : key === AWARD_XP_SETTING;
        });
    }

    beforeEach(() => {
        vi.clearAllMocks();
        EncounterOutcome.settledCombatId = null;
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

        it("garde l'expérience quand l'écriture du drapeau échoue, sans propager l'échec", async () => {
            // Le drapeau n'est que la copie de la cagnotte : son refus ne doit ni
            // emporter la résolution de la chute, ni coûter l'expérience à la table.
            const broken = makeCombat();
            broken.setFlag = vi.fn(async () => {
                throw new Error("drapeau refusé");
            });

            await expect(Experience.collect(makeActor({xp: 50}), broken)).resolves.toBe(true);
            expect(Experience.pouchOf(broken).pool).toBe(50);
        });

        it("compte la créature sur-le-champ, sans attendre l'écriture du drapeau", () => {
            // Le dernier ennemi : le combat est supprimé dans le même souffle, et
            // une cagnotte qui attendrait le retour du serveur le perdrait.
            const slow = makeCombat([], 10);

            Experience.collect(makeActor({xp: 200}), slow);

            expect(Experience.pouchOf(slow).pool).toBe(200);
            expect(slow.flags).toEqual({});
        });

        it("n'écrit plus sur un combat dont l'issue vient d'être prononcée", async () => {
            // La fin de rencontre automatique supprime le combat : l'écriture
            // partirait vers un document disparu. L'expérience, elle, est comptée.
            const ending = {...makeCombat(), id: "combat-fini"};
            EncounterOutcome.settledCombatId = "combat-fini";

            await expect(Experience.collect(makeActor({xp: 450}), ending)).resolves.toBe(true);

            expect(ending.setFlag).not.toHaveBeenCalled();
            expect(Experience.pouchOf(ending).pool).toBe(450);
        });

        it("reprend la cagnotte du drapeau quand la mémoire n'en sait rien", async () => {
            // Le MJ a rechargé sa page en plein combat : ce qui était écrit fait foi,
            // et la chute suivante s'y ajoute.
            const resumed = makeCombat();
            resumed.flags[MODULE_ID] = {[EXPERIENCE_FLAG]: {pool: 300, counted: ["Token.1", "Token.2"]}};

            await Experience.collect(makeActor({xp: 100, uuid: "Token.3"}), resumed);

            expect(Experience.pouchOf(resumed)).toEqual({pool: 400, counted: ["Token.1", "Token.2", "Token.3"]});
            expect(resumed.flags[MODULE_ID][EXPERIENCE_FLAG].pool).toBe(400);
        });

        it("préfère le drapeau quand il en sait plus que la mémoire", async () => {
            // Un autre MJ a tenu le combat entre-temps : une cagnotte ne fait que
            // grossir, la plus fournie des deux est la bonne.
            const shared = makeCombat();
            await Experience.collect(makeActor({xp: 100, uuid: "Token.1"}), shared);
            shared.flags[MODULE_ID] = {[EXPERIENCE_FLAG]: {pool: 350, counted: ["Token.1", "Token.2", "Token.3"]}};

            expect(Experience.pouchOf(shared).pool).toBe(350);
        });
    });

    describe("multiplier", () => {
        it("vaut 1 quand rien n'est réglé", () => {
            expect(Experience.multiplier()).toBe(1);
        });

        it("rend l'amplificateur du monde", () => {
            setMultiplier(4);

            expect(Experience.multiplier()).toBe(4);
        });

        it("accepte zéro : la table ne gagne rien des combats", () => {
            setMultiplier(0);

            expect(Experience.multiplier()).toBe(0);
        });

        it("tient pour 1 une valeur négative, vide ou illisible", () => {
            for (const value of [-2, null, undefined, "4", Number.NaN, Infinity]) {
                setMultiplier(value);

                expect(Experience.multiplier()).toBe(1);
            }
        });

        it("ne lève pas quand le réglage n'est pas encore enregistré", () => {
            game.settings.get = vi.fn(() => {
                throw new Error("réglage inconnu");
            });

            expect(Experience.multiplier()).toBe(1);
        });
    });

    describe("bonus", () => {
        it("vaut 0 quand le réglage ne se lit pas", () => {
            // La valeur par défaut, elle, est rendue par Foundry au monde qui n'a
            // touché à rien : elle se vérifie à l'enregistrement du réglage.
            expect(Experience.bonus()).toBe(0);
        });

        it("rend le bonus du monde", () => {
            setBonus(200);

            expect(Experience.bonus()).toBe(200);
        });

        it("tient pour 0 une valeur négative, vide ou illisible", () => {
            for (const value of [-50, null, undefined, "200", Number.NaN, Infinity]) {
                setBonus(value);

                expect(Experience.bonus()).toBe(0);
            }
        });

        it("ne lève pas quand le réglage n'est pas encore enregistré", () => {
            game.settings.get = vi.fn(() => {
                throw new Error("réglage inconnu");
            });

            expect(Experience.bonus()).toBe(0);
        });
    });

    describe("amountOf", () => {
        it("ajoute le bonus à chaque créature de la cagnotte", async () => {
            // Le but du réglage : un rat géant et un acolyte, 75 points à eux deux,
            // en rapportent 475 — de quoi passer le niveau 2 dès le premier combat.
            const fought = makeCombat();
            await Experience.collect(makeActor({xp: 25, uuid: "Token.rat"}), fought);
            await Experience.collect(makeActor({xp: 50, uuid: "Token.acolyte"}), fought);
            setBonus(200);

            expect(Experience.amountOf(fought)).toBe(475);
        });

        it("pèse peu sur une grosse créature", async () => {
            const fought = makeCombat();
            await Experience.collect(makeActor({xp: 1800, uuid: "Token.troll"}), fought);
            setBonus(200);

            expect(Experience.amountOf(fought)).toBe(2000);
        });

        it("passe avant l'amplificateur, qui multiplie le tout", async () => {
            const fought = makeCombat();
            await Experience.collect(makeActor({xp: 25, uuid: "Token.rat"}), fought);
            setBonus(200, 2);

            expect(Experience.amountOf(fought)).toBe(450);
        });

        it("ne verse rien, bonus ou pas, quand l'amplificateur est à zéro", async () => {
            const fought = makeCombat();
            await Experience.collect(makeActor({xp: 25, uuid: "Token.rat"}), fought);
            setBonus(200, 0);

            expect(Experience.amountOf(fought)).toBe(0);
        });

        it("ne donne pas de bonus à qui n'entre pas dans la cagnotte", async () => {
            // Le sbire invoqué et la créature sans expérience chiffrée ne sont pas
            // des victoires : le bonus ne les rachète pas.
            const fought = makeCombat();
            await Experience.collect(makeActor({summoner: "acteur-invocateur", uuid: "Token.sbire"}), fought);
            await Experience.collect(makeActor({xp: null, uuid: "Token.chariot"}), fought);
            setBonus(200);

            expect(Experience.amountOf(fought)).toBe(0);
        });

        it("compte le bonus sur une cagnotte relue du drapeau", () => {
            const resumed = makeCombat();
            resumed.flags[MODULE_ID] = {[EXPERIENCE_FLAG]: {pool: 75, counted: ["Token.1", "Token.2"]}};
            setBonus(200);

            expect(Experience.amountOf(resumed)).toBe(475);
        });
    });

    describe("awardOf", () => {
        const hero = () => makeActor({type: "character", uuid: "Actor.hero"});

        it("rend la cagnotte amplifiée, arrondie", async () => {
            const fought = makeCombat([hero()]);
            await Experience.collect(makeActor({xp: 25}), fought);
            setMultiplier(2.5);

            expect(Experience.amountOf(fought)).toBe(63);
            expect(Experience.awardOf(fought)).toBe(63);
        });

        it("rend zéro quand le versement est éteint", async () => {
            const fought = makeCombat([hero()]);
            await Experience.collect(makeActor({xp: 25}), fought);
            game.settings.get = vi.fn(() => false);

            expect(Experience.awardOf(fought)).toBe(0);
        });

        it("rend zéro quand aucun personnage n'est là pour toucher l'expérience", async () => {
            const fought = makeCombat([makeActor()]);
            await Experience.collect(makeActor({xp: 25, uuid: "Token.2"}), fought);

            expect(Experience.awardOf(fought)).toBe(0);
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

        it("verse le dernier ennemi, dont la chute a refermé le combat", async () => {
            // Le cas qui ne payait rien : un monstre seul, abattu, la rencontre
            // gagnée dans le même souffle. Son drapeau n'est jamais écrit — le
            // combat disparaît — et c'est la cagnotte en mémoire qui est partagée.
            const won = {...makeCombat([makeActor({type: "character", uuid: "Actor.hero"})]), id: "combat-gagne"};
            EncounterOutcome.settledCombatId = "combat-gagne";

            Experience.collect(makeActor({xp: 200, uuid: "Token.seul"}), won);
            await expect(Experience.payout(won)).resolves.toBe(true);

            expect(won.setFlag).not.toHaveBeenCalled();
            expect(dnd5e.applications.Award.awardXP)
                .toHaveBeenCalledWith(200, expect.any(Array), expect.any(Object));
        });

        it("amplifie la cagnotte par le réglage du monde", async () => {
            const {ended, heroes} = makeEndedCombat(75);
            setMultiplier(4);

            await expect(Experience.payout(ended)).resolves.toBe(true);

            expect(dnd5e.applications.Award.awardXP)
                .toHaveBeenCalledWith(300, heroes, {results: expect.any(Map)});
        });

        it("verse le bonus de chaque créature vaincue", async () => {
            const {ended, heroes} = makeEndedCombat(75);
            setBonus(200);

            await expect(Experience.payout(ended)).resolves.toBe(true);

            // Une seule créature comptée dans ce combat : 75 + 200.
            expect(dnd5e.applications.Award.awardXP)
                .toHaveBeenCalledWith(275, heroes, {results: expect.any(Map)});
        });

        it("ne verse rien quand l'amplificateur est à zéro", async () => {
            const {ended} = makeEndedCombat(600);
            setMultiplier(0);

            await expect(Experience.payout(ended)).resolves.toBe(false);
            expect(dnd5e.applications.Award.awardXP).not.toHaveBeenCalled();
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
