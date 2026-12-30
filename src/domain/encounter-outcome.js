import {createStatus, createWarning} from "../core/utils/chat.utils.js";
import {FAIL_COLOR, I18N} from "../core/constants.js";
import {error} from "../core/utils/log.utils.js";
import DeathSave from "./death-save.js";
import {worldFlag} from "../core/utils/settings.utils.js";

/**
 * Clé du réglage de monde qui active la fin de rencontre automatique : l'écran
 * « Hors-jeu » quand les héros sont tous à terre, l'écran de victoire quand les
 * hostiles le sont tous.
 * @type {string}
 */
export const ENCOUNTER_OUTCOME_SETTING = "EncounterOutcome";

/**
 * Les deux issues d'une rencontre, telles qu'elles voyagent jusqu'aux clients et
 * telles que l'écran les habille.
 * @type {{DEFEAT: string, VICTORY: string}}
 */
export const OUTCOME = Object.freeze({
    DEFEAT: "defeat",
    VICTORY: "victory"
});

/**
 * Clé sous laquelle l'issue est glissée dans les options de suppression du
 * combat.
 *
 * C'est le canal de diffusion de la fonctionnalité, et il tient en un mot :
 * Foundry transmet à TOUS les clients les options d'une opération de base, qui
 * leur parviennent en troisième argument de `deleteCombat`. Le module n'a donc
 * besoin ni de socket (`module.json` déclare `"socket": false`) ni d'un drapeau
 * écrit puis relu sur un document qu'on s'apprête à détruire.
 *
 * Préfixée du nom du module : ces options sont partagées par tous les modules à
 * l'écoute du même hook.
 *
 * @type {string}
 */
export const OUTCOME_OPTION = "fqEncounterOutcome";

/**
 * Disposition d'un jeton hostile. Lue sur `CONST` quand Foundry est là, sinon la
 * valeur du noyau (`CONST.TOKEN_DISPOSITIONS.HOSTILE === -1`) : le domaine doit
 * rester interrogeable hors d'une partie.
 *
 * @returns {number} La valeur de la disposition hostile.
 */
function hostileDisposition() {
    const value = globalThis.CONST?.TOKEN_DISPOSITIONS?.HOSTILE;
    return Number.isFinite(value) ? value : -1;
}

/**
 * Ce qui met fin à une rencontre, des deux côtés.
 *
 * DÉFAITE — tous les personnages capables de lancer un jet de sauvegarde contre
 * la mort sont à 0 point de vie : plus personne ne peut se relever de lui-même,
 * la rencontre est perdue. Le statut « mort » est posé sur chacun d'eux, le
 * combat prend fin, et l'écran « Hors-jeu » s'affiche à toute la table.
 *
 * VICTOIRE — toutes les créatures hostiles du combat sont hors de jeu : à 0
 * point de vie, ou déjà retirées du combat par les règles de chute. Le combat
 * prend fin et l'écran de victoire s'affiche.
 *
 * La question est posée au MOMENT DE LA CHUTE (`dnd5e.damageActor`), et non
 * après coup, pour une raison d'inventaire : les règles de chute retirent du
 * combat le PNJ tombé à 0 point de vie, si bien qu'un camp hostile décompté plus
 * tard paraîtrait vide aussi bien parce qu'il a été vaincu que parce qu'il n'a
 * jamais existé. Sous les dégâts, en revanche, tout le monde est encore là : il
 * suffit de constater que plus personne ne tient debout.
 *
 * Tout se joue sur le client du premier MJ actif, seul appelant de
 * {@link EncounterOutcome.resolveDamage} (voir `hook/combat.hook.js`) : le
 * statut « mort » et la fin du combat ne sont écrits qu'une fois. L'écran, lui,
 * est rendu partout — voir `ui/outcome-screen.js`.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class EncounterOutcome {

    /**
     * Identifiant du combat dont l'issue a déjà été prononcée.
     *
     * Plusieurs chutes peuvent se suivre dans le même souffle — une zone qui
     * abat les derniers survivants, un poison qui achève deux combattants coup
     * sur coup — et chacune repose la question. Sans cette marque, le second
     * coup publierait une seconde fois le message et tenterait de supprimer un
     * combat déjà supprimé.
     *
     * Un seul identifiant suffit : une fois le combat détruit, Foundry n'en
     * refera pas un du même identifiant, et le combat suivant portera le sien.
     *
     * @type {string|null}
     */
    static settledCombatId = null;

    /**
     * Indique si la fin de rencontre automatique est activée dans le monde.
     *
     * @returns {boolean} True si la fonctionnalité est activée.
     */
    static isEnabled() {
        return worldFlag(ENCOUNTER_OUTCOME_SETTING);
    }

    /**
     * Les personnages du combat qui peuvent lancer un jet de sauvegarde contre
     * la mort : les acteurs de type `character`, sbires exclus.
     *
     * C'est la définition que les règles de chute appliquent déjà — un PNJ ne
     * lance rien, un sbire se dissipe — et c'est elle qui dit de qui dépend la
     * rencontre : un allié invoqué qui tient encore debout ne sauve pas une
     * équipe entière à terre.
     *
     * @param {Combat} [combat] - Le combat inspecté.
     *
     * @returns {Actor[]} Leurs acteurs, sans doublon d'identité.
     */
    static heroes(combat) {
        return EncounterOutcome.actorsOf(combat, actor =>
            actor.type === "character" && !DeathSave.isMinion(actor));
    }

    /**
     * Les créatures hostiles du combat, reconnues à la disposition de leur
     * jeton.
     *
     * La disposition et non le type d'acteur : un PNJ amical combat aux côtés
     * des héros et ne doit pas tenir la rencontre ouverte, et un personnage
     * retourné contre la table est un ennemi comme un autre.
     *
     * @param {Combat} [combat] - Le combat inspecté.
     *
     * @returns {Actor[]} Leurs acteurs, sans doublon d'identité.
     */
    static hostiles(combat) {
        const hostile = hostileDisposition();
        return EncounterOutcome.actorsOf(combat, (actor, combatant) =>
            EncounterOutcome.dispositionOf(combatant, actor) === hostile);
    }

    /**
     * Les acteurs des combattants retenus par un prédicat.
     *
     * Dédoublonnés par `uuid` : un même acteur peut figurer deux fois dans un
     * combat (deux jetons liés au même personnage), et il serait alors compté
     * deux fois dans un camp qu'on cherche à voir vide.
     *
     * @param {Combat}   [combat] - Le combat inspecté.
     * @param {Function} keep     - Prédicat `(actor, combatant) => boolean`.
     *
     * @returns {Actor[]} Les acteurs retenus.
     */
    static actorsOf(combat, keep) {
        const seen = new Set();
        const actors = [];
        for (const combatant of combat?.combatants ?? []) {
            const actor = combatant?.actor;
            if (!actor || !keep(actor, combatant)) {
                continue;
            }
            const identity = actor.uuid ?? actor.id ?? actor;
            if (seen.has(identity)) {
                continue;
            }
            seen.add(identity);
            actors.push(actor);
        }
        return actors;
    }

    /**
     * La disposition du jeton d'un combattant.
     *
     * Le jeton du combattant d'abord, le prototype de l'acteur ensuite : un
     * combattant dont le jeton a quitté la scène garde un acteur, et une
     * disposition absente ne doit pas se lire comme « hostile ».
     *
     * @param {Combatant} [combatant] - Le combattant inspecté.
     * @param {Actor}     [actor]     - Son acteur.
     *
     * @returns {number|null} Sa disposition, ou null faute de jeton.
     */
    static dispositionOf(combatant, actor) {
        const disposition = combatant?.token?.disposition
            ?? actor?.prototypeToken?.disposition;
        return Number.isFinite(disposition) ? disposition : null;
    }

    /**
     * L'issue que l'état du combat commande, s'il en commande une.
     *
     * La DÉFAITE prime sur la victoire : les deux camps peuvent tomber du même
     * coup — une zone qui emporte tout le monde, le dernier ennemi abattu par un
     * héros qui succombe avec lui — et une table entière à terre est hors de
     * jeu, quoi qu'il advienne de ses adversaires.
     *
     * Un camp VIDE ne conclut rien : un combat sans personnage (le MJ qui fait
     * s'entretuer deux monstres) comme un combat sans hostile (une scène jouée à
     * l'initiative) n'est ni perdu ni gagné.
     *
     * @param {Combat} [combat] - Le combat inspecté.
     *
     * @returns {string|null} Une valeur de {@link OUTCOME}, ou null.
     */
    static outcomeOf(combat) {
        const heroes = EncounterOutcome.heroes(combat);
        if (heroes.length > 0 && heroes.every(actor => DeathSave.isDown(actor))) {
            return OUTCOME.DEFEAT;
        }
        const hostiles = EncounterOutcome.hostiles(combat);
        if (hostiles.length > 0 && hostiles.every(actor => DeathSave.isDown(actor))) {
            return OUTCOME.VICTORY;
        }
        return null;
    }

    /**
     * Repose la question de l'issue après la chute d'un combattant à 0 point de
     * vie, et prononce celle que l'état du combat commande.
     *
     * @param {Actor}  actor    - L'acteur qui vient d'encaisser les dégâts.
     * @param {Combat} [combat] - Le combat en cours.
     *
     * @returns {Promise<string|null>} L'issue prononcée, ou null.
     */
    static async resolveDamage(actor, combat = game.combat) {
        if (!EncounterOutcome.isEnabled() || !DeathSave.isDown(actor)) {
            return null;
        }
        if (!combat?.id || combat.id === EncounterOutcome.settledCombatId) {
            return null;
        }
        const outcome = EncounterOutcome.outcomeOf(combat);
        if (!outcome) {
            return null;
        }
        // La marque est posée AVANT tout travail asynchrone : deux chutes du même
        // souffle n'attendent pas que la première ait fini pour reposer la question.
        EncounterOutcome.settledCombatId = combat.id;
        await EncounterOutcome.settle(combat, outcome);
        return outcome;
    }

    /**
     * Prononce l'issue : message de chat, statut « mort » sur les héros en cas de
     * défaite, puis fin du combat — qui porte l'issue jusqu'à tous les clients.
     *
     * @param {Combat} combat  - Le combat qui s'achève.
     * @param {string} outcome - Une valeur de {@link OUTCOME}.
     *
     * @returns {Promise<void>}
     */
    static async settle(combat, outcome) {
        const defeat = outcome === OUTCOME.DEFEAT;
        if (defeat) {
            createWarning(game.i18n.localize(`${I18N}.EncounterDefeatChat`), {color: FAIL_COLOR});
            await EncounterOutcome.markHeroesDead(combat);
        } else {
            createStatus(game.i18n.localize(`${I18N}.EncounterVictoryChat`));
        }
        await EncounterOutcome.endCombat(combat, outcome);
    }

    /**
     * L'issue de ce combat vient-elle d'être prononcée ?
     *
     * Vrai dès l'instant où elle l'est, avant même que le combat ne soit
     * supprimé : c'est ce que demande celui qui s'apprêtait à écrire sur le
     * combat et n'a plus à le faire — la cagnotte d'expérience, dont le drapeau
     * partirait vers un document en train de disparaître.
     *
     * @param {Combat} [combat] - Le combat interrogé.
     *
     * @returns {boolean} True si ce combat est en train de se refermer sur son issue.
     */
    static isSettling(combat) {
        return combat?.id != null && combat.id === EncounterOutcome.settledCombatId;
    }

    /**
     * Pose le statut « mort » sur tous les personnages de la rencontre perdue.
     *
     * En surcouche (`overlay`), comme le fait la mort d'un personnage isolé :
     * c'est la grande croix sur le jeton, celle qui se voit depuis la scène.
     *
     * Les jetons restent : un personnage mort laisse toujours son corps, et ce
     * qu'il en advient appartient au MJ.
     *
     * @param {Combat} combat - Le combat qui s'achève.
     *
     * @returns {Promise<void>}
     */
    static async markHeroesDead(combat) {
        for (const actor of EncounterOutcome.heroes(combat)) {
            if (typeof actor.toggleStatusEffect !== "function") {
                continue;
            }
            // Un par un et non en parallèle : chaque appel écrit un effet sur son
            // propre acteur, et une rafale de mises à jour concurrentes se marche
            // dessus côté base.
            await actor.toggleStatusEffect("dead", {active: true, overlay: true})
                .catch(e => error(`Statut « mort » sur ${actor.name}`, e));
        }
    }

    /**
     * Met fin au combat, l'issue en bandoulière.
     *
     * L'issue voyage dans les options de suppression : chaque client la reçoit
     * avec le hook `deleteCombat` et en tire son écran. Voir
     * {@link OUTCOME_OPTION}.
     *
     * @param {Combat} combat  - Le combat à supprimer.
     * @param {string} outcome - Une valeur de {@link OUTCOME}.
     *
     * @returns {Promise<void>}
     */
    static async endCombat(combat, outcome) {
        try {
            await combat.delete({[OUTCOME_OPTION]: outcome});
        } catch (e) {
            error("Fin de la rencontre", e);
        }
    }

    /**
     * L'issue portée par les options d'un `deleteCombat`, si c'est cette
     * fonctionnalité qui a mis fin au combat.
     *
     * @param {object} [options] - Les options de l'opération de suppression.
     *
     * @returns {string|null} Une valeur de {@link OUTCOME}, ou null.
     */
    static outcomeOfDeletion(options) {
        const outcome = options?.[OUTCOME_OPTION];
        return Object.values(OUTCOME).includes(outcome) ? outcome : null;
    }
}
