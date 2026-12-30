import {beforeEach, describe, expect, it, vi} from "vitest";
import {MODULE_ID} from "../../src/core/constants.js";
import {AWARD_XP_SETTING} from "../../src/domain/experience.js";
import {ENCOUNTER_OUTCOME_SETTING, OUTCOME, OUTCOME_OPTION} from "../../src/domain/encounter-outcome.js";

/**
 * Le câblage des hooks de combat.
 *
 * Les règles ont chacune leur suite ; ce qui se vérifie ici, c'est ce que le
 * fichier de hooks LEUR PASSE. C'est là qu'un défaut s'est logé une fois : la
 * fin du combat versait la cagnotte sans dire dans quelles circonstances il
 * s'achevait, et un groupe anéanti empochait le butin de sa propre défaite.
 *
 * `src/hook/combat.hook.js` branche à l'import : d'où le `resetModules` et
 * l'import dynamique, un module ESM n'étant évalué qu'une fois par registre.
 */

/** Les handlers branchés, par nom de hook : un même hook en porte plusieurs. */
let handlers;

/**
 * Pose un monde factice et branche les hooks du module.
 *
 * @returns {Promise<void>}
 */
async function branch() {
    handlers = {};
    globalThis.Hooks = {
        on: vi.fn((name, handler) => {
            (handlers[name] ??= []).push(handler);
        }),
        once: vi.fn(),
        call: vi.fn(),
        callAll: vi.fn()
    };

    game.userId = "gm1";
    game.users = {activeGM: {id: "gm1"}};
    game.settings.get = vi.fn((namespace, key) =>
        namespace === MODULE_ID && key === AWARD_XP_SETTING ? true : undefined);

    await import("../../src/hook/combat.hook.js");
}

/**
 * Rejoue la fin d'un combat chez tous les handlers qui l'écoutent.
 *
 * @param {object} [options] - Les options de la suppression.
 *
 * @returns {Promise<void>}
 */
async function endCombat(options) {
    const combat = {id: "combat1", combatants: []};
    for (const handler of handlers.deleteCombat ?? []) {
        await handler(combat, options, "gm1");
    }
}

describe("deleteCombat — le versement de la cagnotte", () => {

    /** Ce que le versement a reçu comme circonstances. */
    let payout;

    beforeEach(async () => {
        // Le registre est vidé UNE fois, avant les deux imports : le module de
        // hooks doit recevoir l'instance d'`experience.js` qu'on espionne, et un
        // second `resetModules` entre les deux lui en donnerait une neuve.
        vi.resetModules();
        const Experience = (await import("../../src/domain/experience.js")).default;
        payout = vi.spyOn(Experience, "payout").mockResolvedValue(true);
        await branch();
    });

    it("ne verse rien quand la rencontre a été perdue", async () => {
        await endCombat({[OUTCOME_OPTION]: OUTCOME.DEFEAT});

        expect(payout).toHaveBeenCalledTimes(1);
        expect(payout.mock.calls[0][1]).toEqual({lost: true});
    });

    it("verse sur une victoire", async () => {
        await endCombat({[OUTCOME_OPTION]: OUTCOME.VICTORY});

        expect(payout.mock.calls[0][1]).toEqual({lost: false});
    });

    it("verse quand le MJ referme le combat lui-même", async () => {
        // Aucune issue dans les options : la rencontre n'a pas été tranchée.
        await endCombat({});

        expect(payout.mock.calls[0][1]).toEqual({lost: false});
    });
});

describe("dnd5e.damageActor — le dernier ennemi d'une rencontre", () => {

    /**
     * Un combat à un héros debout et un monstre seul, qui vient de tomber.
     *
     * Sa suppression rejoue `deleteCombat` chez les handlers, comme Foundry le
     * fait une fois le serveur revenu — et `setFlag` refuse d'écrire sur un
     * combat supprimé, comme lui.
     *
     * @returns {{combat: object, monster: object, hero: object}} Le combat et ses deux acteurs.
     */
    function lastStand() {
        const hero = {type: "character", uuid: "Actor.hero", name: "Héroïne", flags: {},
            system: {attributes: {hp: {value: 12}}, details: {}}};
        const monster = {type: "npc", uuid: "Scene.s.Token.t.Actor.ogre", name: "Ogre", flags: {},
            system: {attributes: {hp: {value: 0}}, details: {xp: {value: 450}}}};
        let deleted = false;
        const combat = {
            id: "combat-ogre",
            flags: {},
            combatants: [
                {actor: hero, token: {disposition: globalThis.CONST.TOKEN_DISPOSITIONS.FRIENDLY}},
                {actor: monster, token: {disposition: globalThis.CONST.TOKEN_DISPOSITIONS.HOSTILE}}
            ],
            setFlag: vi.fn(async () => {
                if (deleted) throw new Error("le combat n'existe plus");
            }),
            delete: vi.fn(async options => {
                deleted = true;
                for (const handler of handlers.deleteCombat ?? []) {
                    await handler(combat, options, "gm1");
                }
            })
        };
        return {combat, monster, hero};
    }

    beforeEach(async () => {
        vi.resetModules();
        await branch();
        // Les deux réglages qu'une table d'arcade allume ensemble : l'expérience
        // des créatures vaincues, et la fin de rencontre automatique.
        game.settings.get = vi.fn((namespace, key) =>
            namespace === MODULE_ID && [AWARD_XP_SETTING, ENCOUNTER_OUTCOME_SETTING].includes(key) ? true : undefined);
        globalThis.dnd5e = {
            applications: {Award: {awardXP: vi.fn(async () => undefined), displayAwardMessages: vi.fn()}}
        };
    });

    it("verse son expérience, alors que sa chute referme le combat", async () => {
        // Le défaut d'origine : la victoire supprimait le combat avant que le
        // drapeau de la cagnotte ne soit écrit, et le dernier monstre abattu — le
        // seul, ici — ne rapportait rien.
        const {combat, monster, hero} = lastStand();
        game.combat = combat;

        await Promise.all(handlers["dnd5e.damageActor"].map(handler => handler(monster, {}, {}, "gm1")));
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(combat.delete).toHaveBeenCalledWith({[OUTCOME_OPTION]: OUTCOME.VICTORY});
        expect(combat.setFlag).not.toHaveBeenCalled();
        expect(dnd5e.applications.Award.awardXP).toHaveBeenCalledTimes(1);
        expect(dnd5e.applications.Award.awardXP).toHaveBeenCalledWith(450, [hero], {results: expect.any(Map)});
    });
});
