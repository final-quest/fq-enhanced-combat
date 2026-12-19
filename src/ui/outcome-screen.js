import {I18N} from "../core/constants.js";
import {OUTCOME} from "../domain/encounter-outcome.js";

/**
 * Classe CSS de l'écran, racine de tout ce que la feuille de style habille.
 * Préfixée `fqec-` comme le reste du module : fq-card-engine occupe déjà `fq-`,
 * et les deux peuvent tourner dans le même monde.
 * @type {string}
 */
export const OUTCOME_CLASS = "fqec-outcome";

/**
 * Hook appelé quand l'écran de fin de rencontre est quitté, avec l'issue qu'il
 * portait (une valeur de `OUTCOME`) en seul argument.
 *
 * C'est le signal que la table a fini de lire l'issue et reprend la main. Les
 * modules qui enchaînent dessus s'y branchent plutôt que de surveiller le DOM :
 * fq-arcades y ramène l'expédition à son menu principal.
 *
 * Nommé comme les hooks de dnd5e, espace de noms en tête : il voisine ceux des
 * autres modules dans un `Hooks.on` du monde.
 *
 * @type {string}
 */
export const LEAVE_HOOK = "fqEnhancedCombat.leaveOutcomeScreen";

/**
 * Les libellés de chaque issue, par leur suffixe de clé i18n. Une table plutôt
 * qu'un `if` : l'écran ne connaît des issues que leur habillage, et une
 * troisième (une fuite, une reddition) n'aurait qu'une ligne à ajouter ici.
 * @type {object}
 */
const LABELS = Object.freeze({
    [OUTCOME.DEFEAT]: {modifier: "is-defeat", title: "EncounterDefeatTitle", text: "EncounterDefeatText"},
    [OUTCOME.VICTORY]: {modifier: "is-victory", title: "EncounterVictoryTitle", text: "EncounterVictoryText"}
});

/**
 * L'écran de fin de rencontre : « Hors-jeu » quand la table est à terre, la
 * victoire quand plus un hostile ne tient debout.
 *
 * Un voile posé sur toute la fenêtre, pas une fenêtre de Foundry : il n'a rien à
 * déplacer ni à redimensionner, et une `Application` l'aurait fait figurer dans
 * la pile des fenêtres, d'où un clic sur la scène l'aurait renvoyé derrière la
 * carte. Il est en revanche TOUJOURS renvoyable — clic sur le voile, bouton,
 * touche d'échappement — car la séance continue après lui : le MJ a un corps à
 * ramasser et une suite à raconter.
 *
 * Rendu sur CHAQUE client, et non sur celui du MJ seul : c'est le hook
 * `deleteCombat` qui le déclenche, et l'issue lui parvient dans les options de
 * suppression du combat (voir `domain/encounter-outcome.js`).
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class OutcomeScreen {

    /**
     * La fonction qui retire l'écran à l'écoute du clavier, gardée le temps que
     * l'écran est à l'affiche : sans elle, l'écouteur de touche survivrait au
     * voile qu'il devait fermer.
     * @type {Function|null}
     */
    static release = null;

    /**
     * L'issue du voile à l'affiche, gardée pour la passer au hook de sortie : au
     * moment où l'on quitte l'écran, il n'y a plus de DOM où la relire.
     * @type {string|null}
     */
    static outcome = null;

    /**
     * Affiche l'écran d'une issue, après avoir retiré celui qui serait resté.
     *
     * @param {string} outcome - Une valeur de `OUTCOME`.
     *
     * @returns {HTMLElement|null} Le voile posé, ou null si l'issue est inconnue
     *          ou si aucun document n'est là pour l'accueillir.
     */
    static show(outcome) {
        const labels = LABELS[outcome];
        if (!labels || !globalThis.document?.body) {
            return null;
        }
        OutcomeScreen.dismiss();

        const screen = OutcomeScreen.build(labels);
        document.body.append(screen);
        OutcomeScreen.bind(screen);
        OutcomeScreen.outcome = outcome;
        return screen;
    }

    /**
     * Construit le voile et son panneau : le titre, la phrase qui l'explique, et
     * le bouton qui le renvoie.
     *
     * @param {object} labels - L'entrée de `LABELS` de l'issue.
     *
     * @returns {HTMLElement} Le voile construit.
     */
    static build({modifier, title, text}) {
        const screen = document.createElement("div");
        screen.classList.add(OUTCOME_CLASS, modifier);
        // Lu à voix haute par les lecteurs d'écran dès son apparition : l'issue
        // d'une rencontre n'est pas une décoration.
        screen.setAttribute("role", "alertdialog");
        screen.setAttribute("aria-label", game.i18n.localize(`${I18N}.${title}`));

        const panel = document.createElement("div");
        panel.classList.add(`${OUTCOME_CLASS}-panel`);

        const heading = document.createElement("div");
        heading.classList.add(`${OUTCOME_CLASS}-title`);
        heading.textContent = game.i18n.localize(`${I18N}.${title}`);

        const caption = document.createElement("div");
        caption.classList.add(`${OUTCOME_CLASS}-text`);
        caption.textContent = game.i18n.localize(`${I18N}.${text}`);

        const button = document.createElement("button");
        button.type = "button";
        button.classList.add(`${OUTCOME_CLASS}-dismiss`);
        button.textContent = game.i18n.localize(`${I18N}.EncounterDismiss`);

        panel.append(heading, caption, button);
        screen.append(panel);
        return screen;
    }

    /**
     * Branche les trois façons de renvoyer l'écran.
     *
     * Le clic sur le PANNEAU est arrêté là : sans cela, viser le bouton et le
     * manquer de deux pixels fermerait l'écran par le voile qui est derrière.
     *
     * @param {HTMLElement} screen - Le voile posé.
     *
     * @returns {void}
     */
    static bind(screen) {
        screen.addEventListener("click", () => OutcomeScreen.dismiss());
        screen.querySelector(`.${OUTCOME_CLASS}-panel`)
            ?.addEventListener("click", event => event.stopPropagation());
        screen.querySelector(`.${OUTCOME_CLASS}-dismiss`)
            ?.addEventListener("click", () => OutcomeScreen.dismiss());

        const onKey = event => {
            if (event.key === "Escape") {
                OutcomeScreen.dismiss();
            }
        };
        // En CAPTURE : Foundry écoute lui aussi la touche d'échappement et la
        // consomme pour ouvrir son menu, sur `document` comme ici.
        document.addEventListener("keydown", onKey, true);
        OutcomeScreen.release = () => document.removeEventListener("keydown", onKey, true);
    }

    /**
     * Retire l'écran et son écouteur de clavier, puis annonce par
     * {@link LEAVE_HOOK} que l'issue a été quittée.
     *
     * Le hook part APRÈS le retrait du voile, et seulement si un voile était bien
     * là : un module qui s'y branche pour ouvrir autre chose — un menu, une scène —
     * doit le faire sur un écran déjà libéré, et le renvoi d'un écran absent n'est
     * pas une sortie.
     *
     * Sans effet, donc, s'il n'y a rien à renvoyer : les trois façons de quitter
     * l'écran peuvent se suivre sur le même voile.
     *
     * @returns {void}
     */
    static dismiss() {
        OutcomeScreen.release?.();
        OutcomeScreen.release = null;

        const posted = globalThis.document?.querySelectorAll?.(`.${OUTCOME_CLASS}`) ?? [];
        posted.forEach(screen => screen.remove());

        const outcome = OutcomeScreen.outcome;
        OutcomeScreen.outcome = null;
        if (posted.length > 0) {
            globalThis.Hooks?.callAll?.(LEAVE_HOOK, outcome);
        }
    }
}
