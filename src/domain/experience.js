import {MODULE_ID} from "../core/constants.js";
import DeathSave from "./death-save.js";
import {debug, error} from "../core/utils/log.utils.js";

/**
 * Clé du réglage de monde qui fait verser aux personnages l'expérience des
 * créatures vaincues, à la fin du combat.
 * @type {string}
 */
export const AWARD_XP_SETTING = "AwardXpOnDefeat";

/**
 * Clé du drapeau de combat qui porte la cagnotte : `{pool, counted}`, le total
 * accumulé et les créatures déjà comptées.
 * @type {string}
 */
export const EXPERIENCE_FLAG = "experience";

/**
 * L'expérience des créatures vaincues, versée aux personnages à la fin du combat.
 *
 * DEUX TEMPS, et c'est tout le sujet. Une créature tombée à 0 point de vie QUITTE
 * le combat — c'est la règle des jets de sauvegarde contre la mort, qui retire son
 * combattant et parfois son jeton (voir `domain/death-save.js`) — si bien qu'une
 * somme faite à la fin sur les combattants restants ne verrait plus aucun des
 * monstres abattus. L'expérience est donc relevée AU MOMENT DE LA CHUTE, dans une
 * cagnotte portée par un drapeau du combat, et partagée quand le MJ met fin au
 * combat.
 *
 * La cagnotte ne dépend pas pour autant des jets de sauvegarde contre la mort :
 * la chute est lue sur l'acteur lui-même, et les deux fonctionnalités s'activent
 * séparément.
 *
 * NE RAPPORTENT RIEN : un personnage joueur, un sbire invoqué (l'allié qui se
 * dissipe n'est pas une victoire), une créature dont le facteur de puissance ne
 * vaut aucune expérience, et une créature absente du combat — la cagnotte est
 * celle du combat, un monstre abattu hors du tracker n'y verse pas.
 *
 * Les écritures du drapeau sont SÉRIALISÉES : une zone qui abat trois gobelins
 * appelle {@link Experience.collect} trois fois de suite, et trois
 * lectures-modifications-écritures concurrentes du même drapeau n'en garderaient
 * qu'une.
 *
 * Tout se joue sur le client du premier MJ actif (voir `hook/combat.hook.js`) :
 * la cagnotte et les points d'expérience ne sont écrits qu'une fois.
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class Experience {

    /**
     * La file des écritures de la cagnotte : chacune attend la précédente.
     * @type {Promise}
     */
    static #writes = Promise.resolve();

    /**
     * Le réglage est-il actif dans ce monde ?
     *
     * @returns {boolean} True si l'expérience doit être versée en fin de combat.
     */
    static isEnabled() {
        return game.settings.get(MODULE_ID, AWARD_XP_SETTING) === true;
    }

    /**
     * L'expérience que verse une créature vaincue — celle que le système dnd5e
     * dérive de son facteur de puissance.
     *
     * Rend 0 pour tout ce qui n'est pas une victoire : un personnage joueur, un
     * sbire invoqué, et une créature dont l'expérience n'est pas chiffrée (un
     * véhicule, notamment).
     *
     * @param {Actor} [actor] - L'acteur inspecté.
     *
     * @returns {number} L'expérience versée, 0 si la créature ne verse rien.
     */
    static xpOf(actor) {
        if (actor == null || actor.type === "character" || DeathSave.isMinion(actor)) {
            return 0;
        }
        const xp = Number(actor.system?.details?.xp?.value);
        return Number.isFinite(xp) && xp > 0 ? xp : 0;
    }

    /**
     * La créature est-elle à terre, et verse-t-elle quelque chose ? Lu avant le
     * garde du premier MJ actif : un coup porté qui ne tue personne ne doit pas
     * faire parler l'avertissement « aucun MJ connecté ».
     *
     * @param {Actor} [actor] - L'acteur qui vient d'encaisser des dégâts.
     *
     * @returns {boolean} True si sa chute alimente la cagnotte.
     */
    static isAwardable(actor) {
        return DeathSave.isDown(actor) && Experience.xpOf(actor) > 0;
    }

    /**
     * Identité de la créature dans la cagnotte. L'uuid plutôt que l'identifiant
     * d'acteur : trente gobelins non liés partagent le même acteur et doivent
     * compter trente fois, chacun par son jeton.
     *
     * @param {Actor} [actor] - L'acteur à identifier.
     *
     * @returns {string|null} Son identité, ou null s'il n'en a pas.
     */
    static identify(actor) {
        return actor?.uuid ?? actor?.id ?? null;
    }

    /**
     * La cagnotte d'un combat, lue sur les drapeaux et jamais par `getFlag` :
     * comme le compte à rebours du tour, un objet nu suffit, et un combat qui
     * vient d'être supprimé garde ses drapeaux en mémoire.
     *
     * @param {Combat} [combat] - Le combat interrogé.
     *
     * @returns {{pool: number, counted: string[]}} Le total accumulé et les
     *          créatures déjà comptées.
     */
    static pouchOf(combat) {
        const flag = combat?.flags?.[MODULE_ID]?.[EXPERIENCE_FLAG];
        const pool = Number(flag?.pool);
        return {
            pool: Number.isFinite(pool) ? pool : 0,
            counted: Array.isArray(flag?.counted) ? flag.counted : []
        };
    }

    /**
     * Verse à la cagnotte l'expérience de la créature qui vient de tomber.
     *
     * L'écriture prend la file : deux chutes simultanées écriraient sinon le même
     * drapeau à partir de la même lecture, et la seconde effacerait la première.
     * Un échec est journalisé sans être propagé — une cagnotte perdue ne doit pas
     * emporter la résolution de la chute.
     *
     * @param {Actor}  actor    - La créature tombée à 0 point de vie.
     * @param {Combat} [combat] - Le combat en cours.
     *
     * @returns {Promise<boolean>} True si l'expérience a rejoint la cagnotte.
     */
    static collect(actor, combat = game.combat) {
        Experience.#writes = Experience.#writes
            .then(() => Experience.append(actor, combat))
            .catch(e => {
                error("expérience : la cagnotte n'a pas pu être tenue", e);
                return false;
            });
        return Experience.#writes;
    }

    /**
     * L'écriture elle-même, appelée par {@link Experience.collect} dans sa file.
     *
     * Une créature déjà comptée ne verse pas une seconde fois : les dégâts qui
     * s'acharnent sur un cadavre repassent par là, et un monstre soigné puis
     * réabattu reste une seule victoire.
     *
     * @param {Actor}  actor    - La créature tombée à 0 point de vie.
     * @param {Combat} [combat] - Le combat en cours.
     *
     * @returns {Promise<boolean>} True si la cagnotte a été écrite.
     */
    static async append(actor, combat) {
        const xp = Experience.xpOf(actor);
        const id = Experience.identify(actor);
        if (xp <= 0 || id == null || typeof combat?.setFlag !== "function") {
            return false;
        }
        const {pool, counted} = Experience.pouchOf(combat);
        if (counted.includes(id)) {
            return false;
        }
        await combat.setFlag(MODULE_ID, EXPERIENCE_FLAG, {pool: pool + xp, counted: [...counted, id]});
        debug(`expérience : ${actor.name} verse ${xp} PX (cagnotte : ${pool + xp})`);
        return true;
    }

    /**
     * Partage la cagnotte entre les personnages du combat, par l'application du
     * système dnd5e : c'est elle qui divise, écrit l'expérience de chacun et
     * publie le détail dans le chat.
     *
     * La file des écritures est attendue d'abord : la créature abattue juste avant
     * que le MJ ne ferme le combat doit figurer dans la cagnotte.
     *
     * Une rencontre PERDUE ne paie rien, et la cagnotte disparaît avec le
     * combat : personne n'a survécu pour toucher l'expérience des monstres
     * abattus en chemin. Le cas ne se posait pas quand les personnages mouraient
     * un à un — un mort quitte le combat et ne figure donc plus parmi les
     * destinataires — mais la fin de rencontre automatique (voir
     * `domain/encounter-outcome.js`) supprime le combat avec toute la table
     * encore dedans, à terre : sans ce refus, un groupe anéanti empocherait le
     * butin de sa propre défaite.
     *
     * Rien n'est écrit sur le combat : il est supprimé au moment où cette méthode
     * est appelée, et ses drapeaux ne survivent qu'en mémoire.
     *
     * @param {Combat}  combat         - Le combat qui s'achève.
     * @param {object}  [options]      - Les circonstances de sa fin.
     * @param {boolean} [options.lost] - La rencontre a-t-elle été perdue ?
     *
     * @returns {Promise<boolean>} True si l'expérience a été versée.
     */
    static async payout(combat, {lost = false} = {}) {
        await Experience.#writes;
        if (lost) {
            debug("expérience : rencontre perdue, la cagnotte n'est pas versée");
            return false;
        }
        const {pool} = Experience.pouchOf(combat);
        const destinations = Experience.destinations(combat);
        if (pool <= 0 || destinations.length === 0) {
            return false;
        }
        const award = globalThis.dnd5e?.applications?.Award;
        if (typeof award?.awardXP !== "function") {
            error("expérience : le système dnd5e n'expose pas Award.awardXP");
            return false;
        }
        debug(`expérience : ${pool} PX partagés entre ${destinations.length} personnage(s)`);
        const results = new Map();
        await award.awardXP(pool, destinations, {results});
        award.displayAwardMessages?.(results);
        return true;
    }

    /**
     * Les personnages entre lesquels la cagnotte est partagée : ceux qui figurent
     * au combat, chacun une fois.
     *
     * Les combattants du combat plutôt qu'un groupe désigné : l'expérience va à
     * ceux qui se sont battus, sans demander au MJ de tenir à jour un acteur de
     * groupe. Conséquence assumée, un personnage mort a quitté le combat et ne
     * touche rien — au MJ d'en décider autrement d'un `/award` dans le chat.
     *
     * @param {Combat} [combat] - Le combat qui s'achève.
     *
     * @returns {Actor[]} Les personnages joueurs encore en lice.
     */
    static destinations(combat) {
        const characters = [];
        for (const combatant of combat?.combatants ?? []) {
            const actor = combatant?.actor;
            if (actor?.type === "character" && !characters.includes(actor)) {
                characters.push(actor);
            }
        }
        return characters;
    }
}
