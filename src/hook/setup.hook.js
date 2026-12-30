import {MODULE_ID} from "../core/constants.js";
import {info} from "../core/utils/log.utils.js";
import DeathSave, {FALLEN_HOOK} from "../domain/death-save.js";
import EncounterOutcome, {OUTCOME} from "../domain/encounter-outcome.js";
import Experience from "../domain/experience.js";
import OutcomeScreen, {LEAVE_HOOK} from "../ui/outcome-screen.js";
import TurnTimer from "../domain/turn-timer.js";

Hooks.once("setup", function () {
    // Les réglages sont relevés une fois, ici : `init` enregistre, `setup` lit.
    // Le reste du module se sert de CONFIG (voir `src/init-enhanced-combat.js`).
    CONFIG.FqEnhancedCombat.options.debug = game.settings.get(MODULE_ID, "Debug");

    // Interface publique offerte aux autres modules :
    // `game.modules.get("fq-enhanced-combat").api`. Vide pour l'instant — c'est
    // par là que fq-card-engine appellera les fonctionnalités qu'il lui cède.
    const module = game.modules.get(MODULE_ID);
    if (module) {
        module.api = {
            /**
             * Jets de sauvegarde contre la mort. `skipsTurn` dit si le début de
             * tour d'un acteur est pris en charge ici : fq-card-engine s'en sert
             * pour ne pas faire piocher un porteur à terre. `fallenHook` donne le
             * nom du hook appelé quand un PNJ ou un sbire tombe et quitte le
             * combat, pour habiller sa chute avant que son jeton ne parte.
             */
            deathSave: {
                isEnabled: () => DeathSave.isEnabled(),
                skipsTurn: actor => DeathSave.skipsTurn(actor),
                fallenHook: FALLEN_HOOK
            },

            /**
             * Fin de rencontre. `OUTCOME` nomme les deux issues et `leaveHook`
             * donne le nom du hook appelé quand l'écran est quitté : un module
             * qui enchaîne dessus — fq-arcades ramène au menu principal — n'a
             * ainsi aucune chaîne à recopier. `outcomeOfDeletion` lit l'issue
             * dans les options d'un `deleteCombat`, pour savoir si c'est cette
             * règle qui a mis fin au combat ou le MJ lui-même.
             */
            encounterOutcome: {
                isEnabled: () => EncounterOutcome.isEnabled(),
                outcomeOfDeletion: options => EncounterOutcome.outcomeOfDeletion(options),
                dismissScreen: () => OutcomeScreen.dismiss(),
                leaveHook: LEAVE_HOOK,
                OUTCOME
            },

            /**
             * Compte à rebours du tour. `remainingMs` rend le temps qu'il reste au
             * combattant courant, ou `null` si son tour n'est pas chronométré :
             * lisible par tous les clients, l'échéance étant partagée par un
             * drapeau du combat.
             */
            experience: {
                isEnabled: () => Experience.isEnabled(),
                multiplier: () => Experience.multiplier(),
                bonus: () => Experience.bonus(),
                awardOf: combat => Experience.awardOf(combat)
            },

            turnTimer: {
                isEnabled: () => TurnTimer.isEnabled(),
                remainingMs: (combat = game.combat) => TurnTimer.remainingMs(combat)
            }
        };
    }

    info(`prêt (v${module?.version ?? "inconnue"})`);
});
