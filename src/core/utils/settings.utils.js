import {MODULE_ID} from "../constants.js";

/**
 * Lecture des réglages de monde du module.
 *
 * Partagée par les fonctionnalités plutôt que recopiée dans chacune : elles
 * posent toutes la même question — « le MJ a-t-il allumé cette règle ? » — et
 * doivent toutes y répondre sans jamais lever.
 */

/**
 * Lit un réglage booléen du monde sans jamais lever. `game.settings.get` lève sur
 * un réglage pas encore enregistré (monde en cours de chargement, suite de tests)
 * et une règle de combat ne doit pas casser un tour pour autant : à défaut de
 * réponse, elle est tenue pour désactivée.
 *
 * @param {string} key - La clé du réglage, sous le nom de ce module.
 *
 * @returns {boolean} True si le réglage vaut explicitement vrai.
 */
export function worldFlag(key) {
    try {
        return game.settings.get(MODULE_ID, key) === true;
    } catch {
        return false;
    }
}
