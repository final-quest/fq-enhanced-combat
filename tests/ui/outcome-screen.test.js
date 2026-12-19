import {afterEach, beforeEach, describe, expect, it} from "vitest";
import OutcomeScreen, {LEAVE_HOOK, OUTCOME_CLASS} from "../../src/ui/outcome-screen.js";
import {OUTCOME} from "../../src/domain/encounter-outcome.js";

/**
 * L'écran de fin de rencontre.
 *
 * Ce qui est vérifié ici, c'est le VOILE : qu'il porte l'habillage de son issue,
 * qu'il n'y en ait jamais deux, et surtout que les trois façons de le renvoyer
 * marchent — un écran qu'on ne peut pas fermer bloque la séance. La règle qui
 * décide de l'issue a sa propre suite
 * (`tests/domain/encounter-outcome.test.js`).
 */

/**
 * Le voile actuellement à l'affiche.
 *
 * @returns {HTMLElement|null} Le voile, ou null s'il n'y en a pas.
 */
function screen() {
    return document.querySelector(`.${OUTCOME_CLASS}`);
}

/**
 * Le texte d'une des zones du voile.
 *
 * @param {string} part - Le suffixe de la classe (`title`, `text`, `dismiss`).
 *
 * @returns {string|undefined} Son texte.
 */
function textOf(part) {
    return screen()?.querySelector(`.${OUTCOME_CLASS}-${part}`)?.textContent;
}

/**
 * Pose dans le document un faux voile que RIEN, dans le module, ne vient plus
 * retirer : il n'est là que pour être emporté par un écouteur resté branché, et
 * dire ainsi qu'il en est resté un.
 *
 * @returns {HTMLElement} Le témoin posé.
 */
function sentinel() {
    const witness = document.createElement("div");
    witness.classList.add(OUTCOME_CLASS, `${OUTCOME_CLASS}-sentinel`);
    document.body.append(witness);
    return witness;
}

/**
 * Presse une touche sur le document, comme le ferait le joueur.
 *
 * @param {string} key - Le nom de la touche.
 *
 * @returns {void}
 */
function press(key) {
    document.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true}));
}

beforeEach(() => {
    document.body.innerHTML = "";
    OutcomeScreen.release = null;
    OutcomeScreen.outcome = null;
    // `Hooks` est posé une fois pour toutes par `tests/setup.js` (zone 1) : ses
    // compteurs d'appels, eux, doivent repartir de zéro à chaque test.
    Hooks.callAll.mockClear();
});

afterEach(() => {
    OutcomeScreen.dismiss();
});

describe("OutcomeScreen.show", () => {
    it("pose le voile de la défaite, titre « Hors-jeu » compris", () => {
        const posted = OutcomeScreen.show(OUTCOME.DEFEAT);

        expect(posted).toBe(screen());
        expect(screen().classList.contains("is-defeat")).toBe(true);
        expect(screen().classList.contains("is-victory")).toBe(false);
        // `game.i18n.localize` rend la clé : c'est la clé attendue qu'on vérifie.
        expect(textOf("title")).toBe("FQCOMBAT.EncounterDefeatTitle");
        expect(textOf("text")).toBe("FQCOMBAT.EncounterDefeatText");
        expect(textOf("dismiss")).toBe("FQCOMBAT.EncounterDismiss");
    });

    it("pose le voile de la victoire", () => {
        OutcomeScreen.show(OUTCOME.VICTORY);

        expect(screen().classList.contains("is-victory")).toBe(true);
        expect(textOf("title")).toBe("FQCOMBAT.EncounterVictoryTitle");
    });

    it("s'annonce aux lecteurs d'écran", () => {
        OutcomeScreen.show(OUTCOME.DEFEAT);

        expect(screen().getAttribute("role")).toBe("alertdialog");
        expect(screen().getAttribute("aria-label")).toBe("FQCOMBAT.EncounterDefeatTitle");
    });

    it("ne pose rien pour une issue inconnue", () => {
        expect(OutcomeScreen.show("draw")).toBeNull();
        expect(OutcomeScreen.show(undefined)).toBeNull();
        expect(screen()).toBeNull();
    });

    it("n'en laisse jamais deux à l'affiche", () => {
        OutcomeScreen.show(OUTCOME.DEFEAT);
        OutcomeScreen.show(OUTCOME.VICTORY);

        expect(document.querySelectorAll(`.${OUTCOME_CLASS}`)).toHaveLength(1);
        expect(screen().classList.contains("is-victory")).toBe(true);
    });
});

describe("OutcomeScreen, renvoi de l'écran", () => {
    it("part au clic sur le voile", () => {
        OutcomeScreen.show(OUTCOME.DEFEAT).click();
        expect(screen()).toBeNull();
    });

    it("part au clic sur son bouton", () => {
        const posted = OutcomeScreen.show(OUTCOME.VICTORY);
        posted.querySelector(`.${OUTCOME_CLASS}-dismiss`).click();
        expect(screen()).toBeNull();
    });

    it("reste au clic sur le panneau, à côté du bouton", () => {
        // Le clic est arrêté sur le panneau : viser le bouton et le manquer de deux
        // pixels ne doit pas fermer l'écran par le voile qui est derrière.
        const posted = OutcomeScreen.show(OUTCOME.DEFEAT);
        posted.querySelector(`.${OUTCOME_CLASS}-panel`).click();
        expect(screen()).not.toBeNull();
    });

    it("part à la touche d'échappement", () => {
        OutcomeScreen.show(OUTCOME.DEFEAT);
        press("Escape");
        expect(screen()).toBeNull();
    });

    it("ignore les autres touches", () => {
        OutcomeScreen.show(OUTCOME.DEFEAT);
        press("Enter");
        expect(screen()).not.toBeNull();
    });

    it("emporte son écouteur de clavier avec lui", () => {
        OutcomeScreen.show(OUTCOME.DEFEAT);
        OutcomeScreen.dismiss();
        expect(OutcomeScreen.release).toBeNull();

        // Le témoin ne serait retiré que par un écouteur SURVIVANT : celui de
        // l'écran renvoyé doit avoir quitté le document avec lui, sans quoi chaque
        // rencontre en laisserait un de plus à écouter le clavier de la séance.
        const witness = sentinel();
        press("Escape");
        expect(screen()).toBe(witness);
    });

    it("n'empile pas les écouteurs quand deux écrans se suivent", () => {
        // `show` renvoie celui qui serait resté : le premier écouteur part avec lui,
        // et le renvoi du second ne laisse personne derrière.
        OutcomeScreen.show(OUTCOME.DEFEAT);
        OutcomeScreen.show(OUTCOME.VICTORY);
        OutcomeScreen.dismiss();

        const witness = sentinel();
        press("Escape");
        expect(screen()).toBe(witness);
    });

    it("se renvoie sans broncher quand il n'y a rien à renvoyer", () => {
        expect(() => OutcomeScreen.dismiss()).not.toThrow();
    });
});

describe("OutcomeScreen, le hook de sortie", () => {

    it("annonce l'issue quittée", () => {
        OutcomeScreen.show(OUTCOME.DEFEAT);
        OutcomeScreen.dismiss();

        expect(Hooks.callAll).toHaveBeenCalledWith(LEAVE_HOOK, OUTCOME.DEFEAT);
    });

    it("part une seule fois, quelle que soit la façon de quitter l'écran", () => {
        OutcomeScreen.show(OUTCOME.VICTORY).click();
        expect(Hooks.callAll).toHaveBeenCalledTimes(1);
        expect(Hooks.callAll).toHaveBeenCalledWith(LEAVE_HOOK, OUTCOME.VICTORY);

        // Le voile est déjà parti : le renvoyer encore n'est plus une sortie.
        OutcomeScreen.dismiss();
        expect(Hooks.callAll).toHaveBeenCalledTimes(1);
    });

    it("part aussi par le bouton et par la touche d'échappement", () => {
        OutcomeScreen.show(OUTCOME.DEFEAT)
            .querySelector(`.${OUTCOME_CLASS}-dismiss`).click();
        expect(Hooks.callAll).toHaveBeenCalledTimes(1);

        OutcomeScreen.show(OUTCOME.VICTORY);
        press("Escape");
        expect(Hooks.callAll).toHaveBeenCalledTimes(2);
        expect(Hooks.callAll).toHaveBeenLastCalledWith(LEAVE_HOOK, OUTCOME.VICTORY);
    });

    it("ne dit rien quand il n'y avait aucun écran à quitter", () => {
        OutcomeScreen.dismiss();
        expect(Hooks.callAll).not.toHaveBeenCalled();
    });

    it("retire le voile AVANT de l'annoncer", () => {
        // Un module qui s'y branche pour ouvrir un menu doit le faire sur un écran
        // déjà libéré, sans quoi son ouverture se jouerait derrière le voile.
        let visible = true;
        Hooks.callAll.mockImplementation(() => {
            visible = Boolean(document.querySelector(`.${OUTCOME_CLASS}`));
        });

        OutcomeScreen.show(OUTCOME.DEFEAT);
        OutcomeScreen.dismiss();

        expect(visible).toBe(false);
        Hooks.callAll.mockReset();
    });

    it("annonce l'issue de l'écran qu'un nouveau remplace", () => {
        OutcomeScreen.show(OUTCOME.DEFEAT);
        OutcomeScreen.show(OUTCOME.VICTORY);

        expect(Hooks.callAll).toHaveBeenCalledTimes(1);
        expect(Hooks.callAll).toHaveBeenCalledWith(LEAVE_HOOK, OUTCOME.DEFEAT);
    });
});
