import {beforeEach, describe, expect, it, vi} from "vitest";
import {registerSettings} from "../../src/config/register-settings.js";
import {I18N, MODULE_ID} from "../../src/core/constants.js";
import {DEATH_SAVE_SETTING, DELETE_NPC_TOKEN_SETTING} from "../../src/domain/death-save.js";
import {AWARD_XP_SETTING, XP_BONUS_SETTING, XP_MULTIPLIER_SETTING} from "../../src/domain/experience.js";
import TurnTimer, {TURN_TIMER_DURATION_SETTING, TURN_TIMER_SETTING} from "../../src/domain/turn-timer.js";

/**
 * Un réglage est enregistré sous le nom du module : `game.settings.get` échoue
 * bruyamment sur un couple (module, clé) jamais enregistré, et la fenêtre de
 * configuration reste vide si les libellés ne sont pas traduits.
 *
 * Les réglages sont retrouvés par leur CLÉ et non par leur rang d'enregistrement :
 * chaque fonctionnalité ajoute le sien, et un test indexé se serait cassé au
 * premier ajout.
 */
describe("registerSettings", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        registerSettings();
    });

    /**
     * Les options passées à `game.settings.register` pour une clé donnée.
     *
     * @param {string} key - La clé du réglage.
     *
     * @returns {object|undefined} Les options, ou undefined si la clé n'est pas enregistrée.
     */
    function optionsOf(key) {
        const call = game.settings.register.mock.calls.find(([, registered]) => registered === key);
        return call?.[2];
    }

    it("enregistre tous ses réglages sous le nom du module", () => {
        const namespaces = new Set(game.settings.register.mock.calls.map(([namespace]) => namespace));

        expect([...namespaces]).toEqual([MODULE_ID]);
    });

    it("enregistre un réglage par fonctionnalité, et pas deux fois la même clé", () => {
        const keys = game.settings.register.mock.calls.map(([, key]) => key);

        expect(keys).toEqual(expect.arrayContaining([
            "Debug", DEATH_SAVE_SETTING, DELETE_NPC_TOKEN_SETTING, "RollInitiative",
            TURN_TIMER_SETTING, TURN_TIMER_DURATION_SETTING, AWARD_XP_SETTING, XP_MULTIPLIER_SETTING,
            XP_BONUS_SETTING]));
        expect(new Set(keys).size).toBe(keys.length);
    });

    it("localise le libellé et l'aide de chaque réglage", () => {
        for (const suffix of ["Debug", "DeathSave", "DeleteNpcToken", "RollInitiative",
            "TurnTimer", "TurnTimerDuration", "AwardXp", "XpMultiplier", "XpBonus"]) {
            expect(game.i18n.localize).toHaveBeenCalledWith(`${I18N}.${suffix}Setting`);
            expect(game.i18n.localize).toHaveBeenCalledWith(`${I18N}.${suffix}SettingHint`);
        }
    });

    it("répercute le changement de Debug dans CONFIG sans attendre un rechargement", () => {
        optionsOf("Debug").onChange(true);

        expect(CONFIG.FqEnhancedCombat.options.debug).toBe(true);
    });

    it("réserve au monde les réglages qui changent les règles du combat", () => {
        // Un réglage `client` laisserait chaque joueur décider si les jets de mort
        // s'appliquent : la règle doit valoir pour la table entière.
        expect(optionsOf(DEATH_SAVE_SETTING).scope).toBe("world");
        expect(optionsOf(DELETE_NPC_TOKEN_SETTING).scope).toBe("world");
        expect(optionsOf("RollInitiative").scope).toBe("world");
        expect(optionsOf(TURN_TIMER_SETTING).scope).toBe("world");
        expect(optionsOf(TURN_TIMER_DURATION_SETTING).scope).toBe("world");
        expect(optionsOf(AWARD_XP_SETTING).scope).toBe("world");
        expect(optionsOf(XP_MULTIPLIER_SETTING).scope).toBe("world");
        expect(optionsOf(XP_BONUS_SETTING).scope).toBe("world");
    });

    it("donne 100 points de bonus par créature tant que le MJ n'a rien réglé", () => {
        // De quoi faire compter les petites créatures : un rat géant passe de 25
        // à 125, un troll de 1 800 à 1 900.
        const bonus = optionsOf(XP_BONUS_SETTING);

        expect(bonus.type).toBe(Number);
        expect(bonus.default).toBe(100);
        expect(bonus.range).toBeUndefined();
    });

    it("laisse l'expérience du système telle quelle tant que le MJ n'a rien amplifié", () => {
        const multiplier = optionsOf(XP_MULTIPLIER_SETTING);

        expect(multiplier.type).toBe(Number);
        expect(multiplier.default).toBe(1);
        // Un champ libre : aucune borne n'empêche ×1,5 ni ×12.
        expect(multiplier.range).toBeUndefined();
    });

    it("laisse les automatismes de combat désactivés par défaut", () => {
        // Ils changent la façon de mener un combat : ce doit être un choix du MJ.
        expect(optionsOf(DEATH_SAVE_SETTING).default).toBe(false);
        expect(optionsOf(DELETE_NPC_TOKEN_SETTING).default).toBe(false);
        expect(optionsOf("RollInitiative").default).toBe(false);
        expect(optionsOf(TURN_TIMER_SETTING).default).toBe(false);
        expect(optionsOf(AWARD_XP_SETTING).default).toBe(false);
    });

    it("propose une durée de tour bornée, pour qu'aucun tour ne soit injouable", () => {
        // Le réglage est un curseur : un tour de zéro seconde expirerait en boucle,
        // un tour d'une heure ne chronométrerait plus rien.
        const duration = optionsOf(TURN_TIMER_DURATION_SETTING);

        expect(duration.default).toBe(TurnTimer.DEFAULT_DURATION);
        expect(duration.range).toEqual({min: TurnTimer.MIN_DURATION, max: TurnTimer.MAX_DURATION, step: 5});
    });

    it("remet le chronomètre à zéro dès qu'un de ses réglages change", () => {
        // Un MJ qui allume le timer, ou rallonge les tours, en pleine bataille doit
        // le voir sur le tour en cours et non au tour suivant.
        const rearm = vi.spyOn(TurnTimer, "rearmForGM").mockResolvedValue(false);

        optionsOf(TURN_TIMER_SETTING).onChange(true);
        optionsOf(TURN_TIMER_DURATION_SETTING).onChange(45);

        expect(rearm).toHaveBeenCalledTimes(2);
    });
});
