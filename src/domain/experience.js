import {MODULE_ID} from "../core/constants.js";
import DeathSave from "./death-save.js";
import EncounterOutcome from "./encounter-outcome.js";
import {debug, error} from "../core/utils/log.utils.js";

/**
 * Clé du réglage de monde qui fait verser aux personnages l'expérience des
 * créatures vaincues, à la fin du combat.
 * @type {string}
 */
export const AWARD_XP_SETTING = "AwardXpOnDefeat";

/**
 * Clé du réglage de monde qui amplifie l'expérience versée : la cagnotte du
 * combat est multipliée par lui au moment du partage.
 * @type {string}
 */
export const XP_MULTIPLIER_SETTING = "XpMultiplier";

/**
 * L'amplificateur d'une table qui n'a rien réglé : l'expérience du système,
 * telle quelle.
 * @type {number}
 */
export const DEFAULT_XP_MULTIPLIER = 1;

/**
 * Clé du réglage de monde qui ajoute une expérience fixe à CHAQUE créature
 * vaincue, quel que soit son facteur de puissance.
 * @type {string}
 */
export const XP_BONUS_SETTING = "XpBonusPerCreature";

/**
 * Le bonus d'une table qui n'a rien réglé : 100 points par créature, de quoi
 * faire compter les plus petites — un rat géant passe de 25 à 125 — sans peser
 * sur les grosses.
 * @type {number}
 */
export const DEFAULT_XP_BONUS = 100;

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
 * La cagnotte est tenue EN MÉMOIRE d'abord, sur le client qui la verse, et le
 * drapeau n'en est que la copie : il sert au MJ qui recharge sa page en plein
 * combat. La raison est le dernier ennemi. Sa chute met fin à la rencontre (voir
 * `domain/encounter-outcome.js`), le combat est supprimé dans le même souffle,
 * et l'écriture du drapeau — un aller-retour avec le serveur — arrivait après la
 * suppression : le dernier monstre abattu ne rapportait rien, et un combat
 * contre un monstre seul ne payait pas du tout. Le compte en mémoire, lui, est
 * fait sur-le-champ.
 *
 * Les écritures du drapeau restent SÉRIALISÉES : une zone qui abat trois
 * gobelins appelle {@link Experience.collect} trois fois de suite, et chaque
 * écriture doit emporter le compte du moment sans doubler la précédente.
 *
 * L'AMPLIFICATEUR (`XpMultiplier`) et le BONUS PAR CRÉATURE
 * (`XpBonusPerCreature`) s'appliquent au partage et non à la cagnotte : elle
 * reste l'expérience brute des créatures, et le MJ qui change un réglage en
 * plein combat change ce que ce combat versera. Le bonus est là pour les
 * PETITS : la table de dnd5e donne 25 points à un rat géant quand il en faut
 * 300 pour le niveau 2, et un amplificateur assez fort pour corriger cela
 * rendrait absurde un facteur de puissance 5. Un montant fixe par créature
 * décuple le rat et ne change presque rien au troll.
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
     * Les cagnottes tenues en mémoire, par combat : celles que ce client a
     * alimentées depuis qu'il est ouvert. Elles survivent à la suppression du
     * combat — c'est tout leur intérêt, le partage ayant lieu après — et ne
     * pèsent rien : deux nombres et une liste d'identités par combat joué.
     * @type {Map<string|object, {pool: number, counted: string[]}>}
     */
    static #pouches = new Map();

    /**
     * Ce qui désigne un combat dans la mémoire : son identifiant, à défaut le
     * document lui-même.
     *
     * @param {Combat} [combat] - Le combat désigné.
     *
     * @returns {string|object|null} Sa clé, ou null faute de combat.
     */
    static #keyOf(combat) {
        return combat?.id ?? combat ?? null;
    }

    /**
     * Le réglage est-il actif dans ce monde ?
     *
     * @returns {boolean} True si l'expérience doit être versée en fin de combat.
     */
    static isEnabled() {
        return game.settings.get(MODULE_ID, AWARD_XP_SETTING) === true;
    }

    /**
     * L'amplificateur d'expérience du monde.
     *
     * Jamais négatif, et jamais indéchiffrable : un réglage pas encore
     * enregistré, vidé ou saisi de travers vaut 1 — l'expérience du système,
     * telle quelle. Zéro est un choix : la table ne gagne rien des combats.
     *
     * @returns {number} L'amplificateur.
     */
    static multiplier() {
        let raw;
        try {
            raw = game.settings.get(MODULE_ID, XP_MULTIPLIER_SETTING);
        } catch {
            return DEFAULT_XP_MULTIPLIER;
        }
        const value = typeof raw === "number" ? raw : Number.NaN;
        return Number.isFinite(value) && value >= 0 ? value : DEFAULT_XP_MULTIPLIER;
    }

    /**
     * Le bonus d'expérience que chaque créature vaincue ajoute à la sienne.
     *
     * Jamais négatif, et jamais indéchiffrable : un réglage pas encore
     * enregistré, vidé ou saisi de travers vaut 0 — aucun bonus. Zéro et non la
     * valeur par défaut : le MJ qui vide le champ dit qu'il n'en veut pas, et
     * {@link DEFAULT_XP_BONUS} ne vaut que pour le monde qui n'y a pas touché,
     * à qui Foundry la rend de lui-même.
     *
     * @returns {number} Le bonus par créature.
     */
    static bonus() {
        let raw;
        try {
            raw = game.settings.get(MODULE_ID, XP_BONUS_SETTING);
        } catch {
            return 0;
        }
        const value = typeof raw === "number" ? raw : Number.NaN;
        return Number.isFinite(value) && value >= 0 ? value : 0;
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
     * La cagnotte d'un combat : le compte tenu en mémoire, à défaut celui du
     * drapeau.
     *
     * Des deux, c'est le PLUS FOURNI qui fait foi — une cagnotte ne fait que
     * grossir. La mémoire l'emporte presque toujours, puisqu'elle précède le
     * drapeau ; le drapeau l'emporte pour le MJ qui vient de recharger sa page,
     * ou qui reprend le combat d'un autre MJ.
     *
     * Le drapeau est lu nu et jamais par `getFlag` : comme le compte à rebours
     * du tour, un objet suffit, et un combat qui vient d'être supprimé garde ses
     * drapeaux en mémoire.
     *
     * @param {Combat} [combat] - Le combat interrogé.
     *
     * @returns {{pool: number, counted: string[]}} Le total accumulé et les
     *          créatures déjà comptées.
     */
    static pouchOf(combat) {
        const flag = combat?.flags?.[MODULE_ID]?.[EXPERIENCE_FLAG];
        const pool = Number(flag?.pool);
        const written = {
            pool: Number.isFinite(pool) ? pool : 0,
            counted: Array.isArray(flag?.counted) ? flag.counted : []
        };
        const held = Experience.#pouches.get(Experience.#keyOf(combat));
        return held && held.counted.length >= written.counted.length ? held : written;
    }

    /**
     * Verse à la cagnotte l'expérience de la créature qui vient de tomber.
     *
     * Le compte est fait TOUT DE SUITE, en mémoire : c'est lui que le partage
     * lira, et la fin du combat peut suivre dans la foulée. L'écriture du
     * drapeau vient ensuite, dans sa file ; son échec est journalisé sans être
     * propagé, et ne retire rien à la cagnotte.
     *
     * @param {Actor}  actor    - La créature tombée à 0 point de vie.
     * @param {Combat} [combat] - Le combat en cours.
     *
     * @returns {Promise<boolean>} True si l'expérience a rejoint la cagnotte.
     */
    static collect(actor, combat = game.combat) {
        if (!Experience.tally(actor, combat)) {
            return Promise.resolve(false);
        }
        Experience.#writes = Experience.#writes
            .then(() => Experience.persist(combat))
            .catch(e => error("expérience : la cagnotte n'a pas pu être recopiée sur le combat", e));
        return Experience.#writes.then(() => true);
    }

    /**
     * Le compte lui-même, synchrone : la créature rejoint la cagnotte tenue en
     * mémoire.
     *
     * Une créature déjà comptée ne verse pas une seconde fois : les dégâts qui
     * s'acharnent sur un cadavre repassent par là, et un monstre soigné puis
     * réabattu reste une seule victoire.
     *
     * @param {Actor}  actor    - La créature tombée à 0 point de vie.
     * @param {Combat} [combat] - Le combat en cours.
     *
     * @returns {boolean} True si la cagnotte a grossi.
     */
    static tally(actor, combat) {
        const xp = Experience.xpOf(actor);
        const id = Experience.identify(actor);
        const key = Experience.#keyOf(combat);
        if (xp <= 0 || id == null || key == null) {
            return false;
        }
        const {pool, counted} = Experience.pouchOf(combat);
        if (counted.includes(id)) {
            return false;
        }
        Experience.#pouches.set(key, {pool: pool + xp, counted: [...counted, id]});
        debug(`expérience : ${actor.name} verse ${xp} PX (cagnotte : ${pool + xp})`);
        return true;
    }

    /**
     * Recopie la cagnotte sur le drapeau du combat, appelée par
     * {@link Experience.collect} dans sa file.
     *
     * Rien n'est écrit sur un combat dont la fin de rencontre automatique vient
     * de prononcer l'issue : il est supprimé dans le même souffle, et l'écriture
     * arriverait sur un document disparu. C'est le cas du dernier ennemi de
     * chaque rencontre — son expérience est déjà en mémoire, où le partage la
     * lira.
     *
     * @param {Combat} [combat] - Le combat en cours.
     *
     * @returns {Promise<boolean>} True si le drapeau a été écrit.
     */
    static async persist(combat) {
        if (typeof combat?.setFlag !== "function" || EncounterOutcome.isSettling(combat)) {
            return false;
        }
        const {pool, counted} = Experience.pouchOf(combat);
        await combat.setFlag(MODULE_ID, EXPERIENCE_FLAG, {pool, counted: [...counted]});
        return true;
    }

    /**
     * Ce que le combat verse en tout, réglages du monde compris : la cagnotte,
     * plus le bonus de chaque créature comptée, le tout amplifié et arrondi —
     * l'expérience d'une fiche dnd5e est un entier.
     *
     * Le bonus passe AVANT l'amplificateur : il dit ce que vaut une créature,
     * l'amplificateur dit à quelle vitesse la table progresse. Un amplificateur
     * à zéro ne verse donc rien, bonus ou pas.
     *
     * Seules les créatures de la cagnotte portent un bonus : un sbire invoqué,
     * ou une créature dont l'expérience n'est pas chiffrée, n'y est pas entré et
     * ne rapporte toujours rien.
     *
     * @param {Combat} [combat] - Le combat interrogé.
     *
     * @returns {number} L'expérience à partager, un entier jamais négatif.
     */
    static amountOf(combat) {
        const {pool, counted} = Experience.pouchOf(combat);
        const worth = pool + counted.length * Experience.bonus();
        return Math.max(0, Math.round(worth * Experience.multiplier()));
    }

    /**
     * Ce que le module verse, ou a versé, pour un combat GAGNÉ : zéro quand le
     * réglage est éteint ou que personne n'est là pour toucher l'expérience,
     * sinon {@link Experience.amountOf}.
     *
     * C'est la question que pose un autre module qui verse lui aussi de
     * l'expérience et ne veut pas la payer deux fois (`api.experience.awardOf`) :
     * FQ Arcades complète ce montant au lieu de le doubler. Elle se pose aussi
     * bien avant qu'après la fin du combat, la cagnotte lui survivant.
     *
     * @param {Combat} [combat] - Le combat interrogé.
     *
     * @returns {number} L'expérience que le module partage pour ce combat.
     */
    static awardOf(combat) {
        if (!Experience.isEnabled() || Experience.destinations(combat).length === 0) {
            return 0;
        }
        return Experience.amountOf(combat);
    }

    /**
     * Partage la cagnotte entre les personnages du combat, par l'application du
     * système dnd5e : c'est elle qui divise, écrit l'expérience de chacun et
     * publie le détail dans le chat.
     *
     * La file des écritures est attendue d'abord : le drapeau du combat doit
     * avoir fini de bouger avant que le système n'écrive sur les fiches.
     *
     * Le montant partagé est la cagnotte, le bonus de chaque créature et
     * l'amplificateur du monde compris (voir {@link Experience.amountOf}).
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
        const amount = Experience.amountOf(combat);
        const destinations = Experience.destinations(combat);
        if (amount <= 0 || destinations.length === 0) {
            return false;
        }
        const award = globalThis.dnd5e?.applications?.Award;
        if (typeof award?.awardXP !== "function") {
            error("expérience : le système dnd5e n'expose pas Award.awardXP");
            return false;
        }
        debug(`expérience : ${amount} PX (cagnotte de ${pool}) partagés entre ${destinations.length} personnage(s)`);
        const results = new Map();
        await award.awardXP(amount, destinations, {results});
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
