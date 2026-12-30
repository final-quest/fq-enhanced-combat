import {beforeEach, describe, expect, it, vi} from "vitest";
import EncounterOutcome, {
    ENCOUNTER_OUTCOME_SETTING, OUTCOME, OUTCOME_OPTION
} from "../../src/domain/encounter-outcome.js";
import {MODULE_ID} from "../../src/core/constants.js";

/**
 * L'issue d'une rencontre : qui la perd, qui la gagne, et qui ne conclut rien.
 *
 * Ce qui est vérifié ici, c'est la RÈGLE de décompte — de quel camp dépend la
 * rencontre, ce qu'un sbire ou un PNJ amical y pèse, et ce que vaut un camp
 * absent — puis les trois gestes qu'elle commande : le message, le statut
 * « mort » et la fin du combat. L'écran, lui, a sa propre suite
 * (`tests/ui/outcome-screen.test.js`) : il ne dépend que de l'issue qu'on lui
 * passe.
 */

/** Donne une identité propre à chaque acteur et à chaque combat simulés. */
let actors = 0;
let combats = 0;

/**
 * Un combattant, tel que le décompte le trouve dans le combat.
 *
 * @param {object}  [options]             - Ce qui le distingue.
 * @param {number}  [options.hp]          - Ses points de vie courants.
 * @param {string}  [options.type]        - Son type dnd5e (`character`, `npc`).
 * @param {number}  [options.disposition] - La disposition de son jeton.
 * @param {boolean} [options.minion]      - Porte l'estampille d'invocation de fq-card-engine.
 * @param {boolean} [options.statuses]    - Le système lui expose `toggleStatusEffect`.
 * @param {string}  [options.uuid]        - Son identité d'acteur.
 *
 * @returns {object} Le combattant simulé, acteur et jeton compris.
 */
function makeCombatant({hp = 0, type = "character", disposition = 1, minion = false,
    statuses = true, uuid = `Actor.${++actors}`} = {}) {
    const actor = {
        id: uuid,
        uuid,
        name: `Acteur ${uuid}`,
        type,
        system: {attributes: {hp: {value: hp}}},
        flags: minion ? {"fq-card-engine": {summonerId: "witch1"}} : {}
    };
    if (statuses) {
        actor.toggleStatusEffect = vi.fn(async () => undefined);
    }
    return {actor, token: disposition === null ? null : {disposition}};
}

/** Un personnage joueur, du côté des héros. */
const hero = options => makeCombatant({type: "character", disposition: 1, ...options});

/** Une créature hostile. */
const foe = options => makeCombatant({type: "npc", disposition: -1, ...options});

/**
 * Un combat peuplé de ces combattants.
 *
 * @param {object[]} combatants - Les combattants, dans l'ordre d'initiative.
 *
 * @returns {object} Le combat simulé.
 */
function makeCombat(combatants) {
    return {
        id: `combat${++combats}`,
        combatants,
        combatant: combatants[0],
        delete: vi.fn(async () => undefined)
    };
}

/**
 * Active (ou non) la fonctionnalité dans les réglages du monde.
 *
 * @param {boolean} enabled - L'état du réglage.
 *
 * @returns {void}
 */
function setEnabled(enabled) {
    game.settings.get = vi.fn((namespace, key) =>
        namespace === MODULE_ID && key === ENCOUNTER_OUTCOME_SETTING ? enabled : undefined);
}

/**
 * Les options avec lesquelles le combat a été supprimé.
 *
 * @param {object} combat - Le combat simulé.
 *
 * @returns {object} Les options du premier appel à `delete`.
 */
function deleteOptions(combat) {
    return combat.delete.mock.calls[0][0];
}

beforeEach(() => {
    // La marque de l'issue déjà prononcée est un état de classe : sans remise à
    // neuf, le premier combat réglé ferait taire tous les suivants.
    EncounterOutcome.settledCombatId = null;
    setEnabled(true);
});

describe("EncounterOutcome.isEnabled", () => {
    it("suit le réglage du monde", () => {
        setEnabled(true);
        expect(EncounterOutcome.isEnabled()).toBe(true);
        setEnabled(false);
        expect(EncounterOutcome.isEnabled()).toBe(false);
    });

    it("se tait sur un réglage pas encore enregistré", () => {
        game.settings.get = vi.fn(() => {
            throw new Error("not a registered game setting");
        });
        expect(EncounterOutcome.isEnabled()).toBe(false);
    });
});

describe("EncounterOutcome.outcomeOf", () => {
    it("prononce la défaite quand plus un personnage ne tient debout", () => {
        const combat = makeCombat([hero({hp: 0}), hero({hp: -3}), foe({hp: 12})]);
        expect(EncounterOutcome.outcomeOf(combat)).toBe(OUTCOME.DEFEAT);
    });

    it("ne conclut rien tant qu'un personnage tient debout", () => {
        const combat = makeCombat([hero({hp: 0}), hero({hp: 1}), foe({hp: 12})]);
        expect(EncounterOutcome.outcomeOf(combat)).toBeNull();
    });

    it("ne compte pas un sbire parmi les personnages dont la rencontre dépend", () => {
        // Un allié invoqué qui tient encore debout ne sauve pas une table à terre.
        const combat = makeCombat([
            hero({hp: 0}), hero({hp: 0, minion: true, type: "character"}), foe({hp: 12})
        ]);
        expect(EncounterOutcome.outcomeOf(combat)).toBe(OUTCOME.DEFEAT);
    });

    it("prononce la victoire quand plus un hostile ne tient debout", () => {
        const combat = makeCombat([hero({hp: 9}), foe({hp: 0}), foe({hp: -4})]);
        expect(EncounterOutcome.outcomeOf(combat)).toBe(OUTCOME.VICTORY);
    });

    it("ne conclut rien tant qu'un hostile tient debout", () => {
        const combat = makeCombat([hero({hp: 9}), foe({hp: 0}), foe({hp: 2})]);
        expect(EncounterOutcome.outcomeOf(combat)).toBeNull();
    });

    it("tient un PNJ amical pour un allié, et non pour un ennemi à abattre", () => {
        // Son jeton est amical : il ne tient pas la rencontre ouverte une fois les
        // hostiles tombés, et ne la perd pas non plus en tombant lui-même.
        const ally = makeCombatant({type: "npc", disposition: 1, hp: 20});
        expect(EncounterOutcome.outcomeOf(makeCombat([hero({hp: 9}), ally, foe({hp: 0})])))
            .toBe(OUTCOME.VICTORY);
        expect(EncounterOutcome.outcomeOf(makeCombat([
            hero({hp: 9}), makeCombatant({type: "npc", disposition: 1, hp: 0}), foe({hp: 5})
        ]))).toBeNull();
    });

    it("ne lit pas une disposition absente comme hostile", () => {
        const unknown = makeCombatant({type: "npc", disposition: null, hp: 0});
        expect(EncounterOutcome.outcomeOf(makeCombat([hero({hp: 9}), unknown]))).toBeNull();
    });

    it("fait primer la défaite quand les deux camps tombent du même coup", () => {
        const combat = makeCombat([hero({hp: 0}), foe({hp: 0})]);
        expect(EncounterOutcome.outcomeOf(combat)).toBe(OUTCOME.DEFEAT);
    });

    it("ne conclut rien sur un camp absent", () => {
        // Deux monstres que le MJ fait s'entretuer : personne n'a perdu la table.
        expect(EncounterOutcome.outcomeOf(makeCombat([foe({hp: 9}), foe({hp: 10})]))).toBeNull();
        // Une scène jouée à l'initiative, sans aucun ennemi : personne n'a gagné.
        expect(EncounterOutcome.outcomeOf(makeCombat([hero({hp: 9})]))).toBeNull();
        expect(EncounterOutcome.outcomeOf(makeCombat([]))).toBeNull();
        expect(EncounterOutcome.outcomeOf(undefined)).toBeNull();
    });

    it("ne compte qu'une fois l'acteur qui figure deux fois dans le combat", () => {
        // Deux jetons liés au même personnage : debout, il tient la rencontre
        // ouverte malgré le double décompte.
        const combat = makeCombat([
            hero({hp: 4, uuid: "Actor.twin"}), hero({hp: 4, uuid: "Actor.twin"}), foe({hp: 12})
        ]);
        expect(EncounterOutcome.heroes(combat)).toHaveLength(1);
        expect(EncounterOutcome.outcomeOf(combat)).toBeNull();
    });

    it("ignore un combattant privé d'acteur", () => {
        const combat = makeCombat([hero({hp: 0}), {actor: null, token: {disposition: -1}}]);
        expect(EncounterOutcome.outcomeOf(combat)).toBe(OUTCOME.DEFEAT);
    });

    it("se rabat sur le prototype de jeton quand le combattant n'en a plus", () => {
        const orphan = makeCombatant({type: "npc", disposition: null, hp: 0});
        orphan.actor.prototypeToken = {disposition: -1};
        expect(EncounterOutcome.outcomeOf(makeCombat([hero({hp: 9}), orphan])))
            .toBe(OUTCOME.VICTORY);
    });
});

describe("EncounterOutcome.resolveDamage", () => {
    it("tue tous les personnages, l'annonce et met fin au combat sur une défaite", async () => {
        const fallen = hero({hp: 0});
        const combat = makeCombat([fallen, hero({hp: -2}), foe({hp: 12})]);

        expect(await EncounterOutcome.resolveDamage(fallen.actor, combat)).toBe(OUTCOME.DEFEAT);

        // Le statut « mort » est posé en surcouche sur CHAQUE personnage, pas
        // seulement sur celui qui vient d'encaisser le coup.
        for (const combatant of combat.combatants.slice(0, 2)) {
            expect(combatant.actor.toggleStatusEffect)
                .toHaveBeenCalledWith("dead", {active: true, overlay: true});
        }
        // L'hostile, lui, n'est pas mort : il a gagné.
        expect(combat.combatants[2].actor.toggleStatusEffect).not.toHaveBeenCalled();

        expect(ChatMessage.create).toHaveBeenCalledTimes(1);
        expect(combat.delete).toHaveBeenCalledTimes(1);
        expect(deleteOptions(combat)).toEqual({[OUTCOME_OPTION]: OUTCOME.DEFEAT});
    });

    it("met fin au combat sans tuer personne sur une victoire", async () => {
        const last = foe({hp: 0});
        const combat = makeCombat([hero({hp: 9}), last]);

        expect(await EncounterOutcome.resolveDamage(last.actor, combat)).toBe(OUTCOME.VICTORY);

        expect(combat.combatants[0].actor.toggleStatusEffect).not.toHaveBeenCalled();
        expect(ChatMessage.create).toHaveBeenCalledTimes(1);
        expect(deleteOptions(combat)).toEqual({[OUTCOME_OPTION]: OUTCOME.VICTORY});
    });

    it("ne fait rien, réglage éteint", async () => {
        setEnabled(false);
        const fallen = hero({hp: 0});
        const combat = makeCombat([fallen]);
        expect(await EncounterOutcome.resolveDamage(fallen.actor, combat)).toBeNull();
        expect(combat.delete).not.toHaveBeenCalled();
    });

    it("ne fait rien pour un acteur encore debout", async () => {
        const standing = hero({hp: 5});
        const combat = makeCombat([standing, foe({hp: 0})]);
        expect(await EncounterOutcome.resolveDamage(standing.actor, combat)).toBeNull();
        expect(combat.delete).not.toHaveBeenCalled();
    });

    it("ne fait rien hors d'un combat", async () => {
        const fallen = hero({hp: 0});
        expect(await EncounterOutcome.resolveDamage(fallen.actor, null)).toBeNull();
    });

    it("ne prononce qu'une fois l'issue d'un même combat", async () => {
        // Une zone qui abat les deux derniers survivants repose la question deux
        // fois : le second coup ne doit ni republier le message ni resupprimer le
        // combat.
        const first = hero({hp: 0});
        const second = hero({hp: 0});
        const combat = makeCombat([first, second, foe({hp: 12})]);

        expect(await EncounterOutcome.resolveDamage(first.actor, combat)).toBe(OUTCOME.DEFEAT);
        expect(await EncounterOutcome.resolveDamage(second.actor, combat)).toBeNull();

        expect(combat.delete).toHaveBeenCalledTimes(1);
        expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    });

    it("prononce l'issue du combat suivant", async () => {
        const first = hero({hp: 0});
        await EncounterOutcome.resolveDamage(first.actor, makeCombat([first, foe({hp: 12})]));

        const next = hero({hp: 0});
        const combat = makeCombat([next, foe({hp: 12})]);
        expect(await EncounterOutcome.resolveDamage(next.actor, combat)).toBe(OUTCOME.DEFEAT);
    });

    it("mène la fin du combat à son terme même si le statut « mort » échoue", async () => {
        // Un acteur verrouillé ne doit pas laisser la rencontre ouverte : la table
        // est à terre, l'écran et la fin du combat lui sont dus.
        const fallen = hero({hp: 0});
        fallen.actor.toggleStatusEffect = vi.fn(async () => {
            throw new Error("verrouillé");
        });
        const combat = makeCombat([fallen, foe({hp: 12})]);

        expect(await EncounterOutcome.resolveDamage(fallen.actor, combat)).toBe(OUTCOME.DEFEAT);
        expect(combat.delete).toHaveBeenCalledTimes(1);
    });

    it("se passe d'un acteur qui n'expose aucun statut", async () => {
        const fallen = hero({hp: 0, statuses: false});
        const combat = makeCombat([fallen, foe({hp: 12})]);
        expect(await EncounterOutcome.resolveDamage(fallen.actor, combat)).toBe(OUTCOME.DEFEAT);
        expect(combat.delete).toHaveBeenCalledTimes(1);
    });

    it("tient la rencontre pour tranchée même si la suppression du combat échoue", async () => {
        const fallen = hero({hp: 0});
        const combat = makeCombat([fallen, foe({hp: 12})]);
        combat.delete = vi.fn(async () => {
            throw new Error("document introuvable");
        });
        // L'échec est journalisé, pas propagé : un combat déjà supprimé ne doit pas
        // faire remonter une exception dans le hook de dégâts.
        await expect(EncounterOutcome.resolveDamage(fallen.actor, combat))
            .resolves.toBe(OUTCOME.DEFEAT);
    });

    it("lit le combat en cours faute d'en recevoir un", async () => {
        const fallen = hero({hp: 0});
        const combat = makeCombat([fallen, foe({hp: 12})]);
        game.combat = combat;
        expect(await EncounterOutcome.resolveDamage(fallen.actor)).toBe(OUTCOME.DEFEAT);
    });
});

describe("EncounterOutcome.isSettling", () => {
    it("dit vrai dès que l'issue du combat est prononcée, avant sa suppression", async () => {
        const last = foe({hp: 0});
        const combat = makeCombat([hero({hp: 9}), last]);
        // La suppression n'aboutit pas : la question se pose pendant qu'elle court.
        combat.delete = vi.fn(() => new Promise(() => undefined));

        expect(EncounterOutcome.isSettling(combat)).toBe(false);
        EncounterOutcome.resolveDamage(last.actor, combat);

        expect(EncounterOutcome.isSettling(combat)).toBe(true);
    });

    it("ne confond pas un autre combat, ni un combat sans identifiant", async () => {
        const last = foe({hp: 0});
        const combat = makeCombat([hero({hp: 9}), last]);
        await EncounterOutcome.resolveDamage(last.actor, combat);

        expect(EncounterOutcome.isSettling(makeCombat([]))).toBe(false);
        expect(EncounterOutcome.isSettling({})).toBe(false);
        expect(EncounterOutcome.isSettling(undefined)).toBe(false);
    });
});

describe("EncounterOutcome.outcomeOfDeletion", () => {
    it("rend l'issue portée par les options de suppression", () => {
        expect(EncounterOutcome.outcomeOfDeletion({[OUTCOME_OPTION]: OUTCOME.VICTORY}))
            .toBe(OUTCOME.VICTORY);
    });

    it("ne rend rien pour un combat que le MJ achève lui-même", () => {
        // Aucune issue dans les options : l'écran ne doit pas s'afficher.
        expect(EncounterOutcome.outcomeOfDeletion({})).toBeNull();
        expect(EncounterOutcome.outcomeOfDeletion(undefined)).toBeNull();
    });

    it("refuse une valeur étrangère aux issues connues", () => {
        expect(EncounterOutcome.outcomeOfDeletion({[OUTCOME_OPTION]: "draw"})).toBeNull();
        expect(EncounterOutcome.outcomeOfDeletion({[OUTCOME_OPTION]: true})).toBeNull();
    });
});
