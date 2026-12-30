Update 3.1.0:
    Feat:
        - "Experience bonus per creature" setting: a fixed amount added to the experience of every defeated creature, whatever its challenge rating. dnd5e gives 25 points for a giant rat when level 2 takes 300, and a multiplier strong enough to fix that makes a challenge 5 creature absurd; a fixed amount does the opposite — at 100, the rat pays 125 and a troll worth 1,800 pays 1,900, so the first levels come fast and the later ones barely move. It comes before the multiplier, which multiplies the whole; only creatures that entered the pool carry it, so a summoned minion still awards nothing. 100 by default, 0 to turn it off; a negative or empty value is read as 0
        - "Experience multiplier" setting: the pool of a fight is multiplied by it when it is split, so a table that wants to level faster than dnd5e does sets one number instead of rewriting challenge ratings — at 4, a Giant Rat pays 100 experience points instead of 25. 1 by default, the system as it is; 0 pays nothing; a negative or empty value is read as 1. The pool itself stays the raw experience of the creatures, and the setting is read when the pool is split
        - The module api gains experience: isEnabled, multiplier, bonus, and awardOf(combat), what the module pays or has paid for a won fight, bonus and multiplier included and 0 when the setting is off or no character is there to be paid. Another module that awards experience too asks it instead of reading the combat flag, and tops the amount up without doubling it: FQ Arcades does
        - "Automatic encounter outcome" setting: the fight ends on its own as soon as one side is out of play, and the outcome is shown full screen to the whole table
        - Defeat, the "Out of play" screen: every character able to roll a death saving throw is at 0 hit points, so no one can get back up on their own. Each of them is marked dead, overlaid on their token, and their bodies stay on the scene
        - Victory: every hostile creature in the fight is at 0 hit points or has already left it. Nothing is written on the fallen, they are already handled by the fall rules
        - A hostile is recognised by its token disposition and not by its actor type: a friendly NPC fighting alongside the party never keeps the encounter open, and a character turned against the table is an enemy like any other
        - A summoned minion counts for neither side's survival: an ally still standing does not save a party that has fallen
        - An empty side settles nothing: two monsters the GM has fight each other, or a scene played on initiative with no enemy at all, are neither lost nor won
        - Defeat takes precedence over victory when both sides fall in the same blow: a table that is entirely down is out of play whatever became of its adversaries
        - The question is asked at the moment of the fall, on dnd5e.damageActor, because the fall rules remove a defeated NPC from the fight: a side counted later would look empty whether it had been beaten or had never existed
        - The screen is rendered on every client without a socket: the outcome travels in the combat deletion options, which Foundry delivers to all of them. A combat the GM ends themselves carries none, and shows nothing
        - The screen is always dismissable — the veil, its button, the escape key — because the session carries on after it
        - Its Close button sits in the middle of the panel, under the outcome
        - Leaving the screen calls the fqEnhancedCombat.leaveOutcomeScreen hook with the outcome, so another module can take over: FQ Arcades reopens its overview after a defeat. The hook fires once the veil is gone, so whatever the handler opens is not left behind it
        - The module's api gains encounterOutcome: isEnabled, outcomeOfDeletion (reads the outcome of a deleteCombat), dismissScreen, leaveHook and the OUTCOME names, so no one has to copy a string
        - Off by default, and independent of the death saving throws setting
    Fix:
        - The last creature killed in an encounter pays its experience. With "Automatic encounter outcome" on, its fall ended the fight and deleted the combat before the pool flag was written, so the last monster of every encounter paid nothing and a fight against a single monster paid nothing at all. The pool is now counted in memory at the moment of the fall, on the client that pays it; the combat flag is only its copy, for a GM who reloads mid-fight, and is no longer written on a combat that is being closed
        - A lost encounter no longer pays experience: the defeat deleted the combat with the whole table still in it, at 0 hit points, so the system shared the pool of every monster killed on the way between characters who are out of play. The fight's end now says under what circumstances it ends, and the pool dies with the combat
        - A combatant at 0 hit points no longer hands over the turn, nor removes itself, in a combat that ended during its two-second reading delay: a GM ending the fight at that moment used to leave an error in the console. A dispelled minion still takes its token away
    Chore:
        - A typo in a variable name is now stopped by the linter. The `no-undef` rule is back on: the names the code may use without importing them — the browser's, Foundry's and dnd5e's — are declared in `eslint.config.js`, by hand and in short lists, since the full list of a browser's names would let `name`, `event` or `status` through. Any other free name fails the lint instead of failing in the middle of a game
        - Test coverage has a floor. The CI now measures coverage on every push and fails under 87 % of statements and lines, 80 % of branches and 81 % of functions — one point under the figures of the day it was set — so coverage can no longer slide back unnoticed
        - CI and release run on Node 24 — Node 20 has reached its end of life — and on the current major of the GitHub actions, which no longer run on the deprecated Node 20 runtime
        - Development tools patched: the 9 `npm audit` alerts are gone (Vitest 4.1.12 and the libraries underneath). Nothing shipped in the module changes
        - Version held at 3.1.0: the 3.0.3 work was never published, so this release carries its content alongside the encounter outcome above
        - Version following FQ Card Engine and the rest of the FQ family: every FQ module is published together on the same number

Update 3.0.2:
    Feat:
        - "Experience from defeated creatures" setting: every creature brought to 0 hit points during a fight pays the experience of its challenge rating into a pool held by the combat, and ending the fight splits that pool between the player characters still in it, through the dnd5e award application
        - The pool is filled at the moment of the fall and not at the end of the fight: a creature at 0 hit points leaves the combat, so a sum made on the remaining combatants would see none of the monsters killed
        - Each creature counts once, by its token: thirty unlinked goblins are thirty victories, a corpse taking further damage is not a new one, and a summoned minion is never one
        - Off by default, and independent of the death saving throws setting
    Fix:
        - Automatic initiative no longer rolls once per combatant: adding a whole group of tokens to the encounter in one go now triggers a single roll pass, which serves every combatant that still needs an initiative
        - No more dice thrown twice for the same combatant: roll passes are serialised, so two overlapping passes can no longer roll the same initiative, and a combatant that joins while the dice are rolling is picked up by the pass in progress
        - The initiative is rolled in the combat the combatant actually joined, instead of the scene's active encounter
        - The "no GM connected" warning is said once per batch instead of once per token
    Chore:
        - Foundry 14.371 and dnd5e 6.1.2 verified

Update 3.0.1:
    Feat:
        - A combatant brought to 0 hit points by damage is now resolved on the spot, without waiting for a turn: an NPC or a minion leaves the fight (and the scene, by the same token rules as before), and a character who was playing their turn sees it end
        - A character's death saving throws stay where the rules put them, at the start of each of their turns; the hand is passed only once per turn, whichever of the two resolutions gets there first
        - "Remove NPC tokens from the scene" setting: an NPC leaving the fight at 0 hit points also has its token deleted, where a dead player character always leaves a body and a minion always takes its own away
        - That setting is off by default and has no effect while death saving throws are off: making an NPC body disappear takes its staging and its loot away from the GM, so it stays the GM's own call
    Chore:
        - Version bump: Foundry 14.369 and dnd5e 6.0.6 verified, two patch releases that needed no change on our side
        - The fall to 0 hit points is caught on dnd5e.damageActor, the only point every damage source goes through: the system's own damage application as much as the direct actor update the FQ Card Engine cards use, and only on a real drop
        - Version following FQ Card Engine and FQ Restrain Movement: the three modules are published together

Update 3.0.0:
    Feat:
        - Turn timer on the turn of combatants owned by a player, passing the hand to the next combatant when it expires
        - Banner in the combat tracker: the remaining time in m:ss, a bar that empties, an alert in the last five seconds
        - The same countdown for everyone: the first active GM writes the turn deadline in a combat flag, and each client derives the remaining time from the server clock (game.time.serverTime) instead of its own
        - A player reloading their page mid-turn sees the time they really have left
        - Foundry's pause freezes the countdown, and resuming gives the player back exactly the time they had left
        - GM-led turns are not timed, and neither is the turn of a combatant at 0 hit points when death saving throws already handle it
        - Two world settings for the timer: activation, and the duration of a turn (slider from 10 to 300 seconds, 60 by default), a change applying to the current turn
        - Death saving throws at the start of the turn of a combatant at 0 hit points: a saving throw for a character (three successes bring them back to 1 hit point, three failures kill them), dispel for a minion, exit from combat for an NPC
        - Initiative rolled on joining combat, for every combatant that does not have one yet
        - Public API game.modules.get("fq-enhanced-combat").api, the entry point through which FQ Card Engine queries this module (deathSave.skipsTurn to know whether a turn start escapes it, turnTimer.remainingMs for the time left on the current turn)
    Chore:
        - First release: the scaffolding, two features taken over from FQ Card Engine and one written here, all three off by default
        - Host of the FQ Card Engine combat features that belong to dnd5e rather than to Final Quest, extracted one at a time so they can be used without the card system
        - Manifest: dnd5e 6.x, Foundry 14, no module dependency, socket disabled - each extraction adds what it needs
        - Loading chain src/init-enhanced-combat.js (window.FqEnhancedCombatModule facade and CONFIG.FqEnhancedCombat namespace), then the init and setup hooks
        - "Debug logs" setting, translated into English and French
        - Toolchain taken from FQ Card Engine: ESLint (same rules), Vitest, and a GitHub CI (lint + tests, release on tag)
        - Version following FQ Card Engine and FQ Restrain Movement: the three modules are published together
