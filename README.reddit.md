# Semalam: Night Market 🏮

Your subreddit is the opponent. Seal up to three rules for your night-market stall; overnight every stall plays 300 turns. At breakfast, watch who robbed you.

Every redditor who plays gets a stall in a *pasar malam*, an Indonesian night market (*semalam* is Indonesian for "last night"). You set your stall's rules before the close; the night does the rest.

## How to play

1. **Open today's post.** It opens on last night's replay, with usernames lettered on the awnings.
2. **Pick a ticket.** Four one-tap rule sets: Haggler, Steady Hand, Pickpocket, Tit for Tat. Each turn a stall does one of four things: GATHER, GUARD, SHARE or STEAL.
3. **Tweak it** to at most three rules, like `if neighbour is a thief → GUARD`. An instant practice night runs on your device against last night's real field, and a what-if tries every legal one-rule change and offers the best one if it beats your rank.
4. **Seal.** Sealed rules stay hidden until the close.
5. **Breakfast.** At the close (08:00 UTC, every day) every sealed stall plays 300 turns, paired with a neighbour each turn. Open the new post and see where you finished, and who robbed you on which turn.

## Why it's different

- **The community is the opponent.** If a redditor robbed you, the verdict names them before any house stall.
- **Every night is new.** The field changes as people seal and re-seal, and the market rotates through seven payoff tables, one per weekday (HARVEST, NIGHT WATCH, FESTIVAL, PAYDAY and more).
- **The street is scouting.** Tap any stall from last night to read its rules; they are public once a night closes.
- **The lantern** goes to the night's best redditor stall, and that username goes in the next day's post title.
- **Keep your streak.** Skip a night and your rules keep trading; tap **KEEP MY STREAK** before the close to keep the streak too. It shows in your user flair.
- **Check it's fair.** The expanded view re-runs the night from the served field and seed and checks the stored result hash.

## For moderators

Install it and the app posts each day's market and settles it on schedule. 30 labelled house stalls join every night, so the market is never empty, even in a small sub. The app writes the post flair ("NIGHT n · k SEALED") and each player's streak flair, which replaces their user-flair text in this sub; mods can switch the streak flair off in the app settings.

## Privacy & safety

Everything runs on Reddit's own infrastructure. **No external services, no outbound network calls, no AI at runtime.** Game state lives in Reddit-hosted Redis, scoped to the subreddit the app is installed in. The app account creates the daily posts, sets flair, and leaves one settle comment on each settled night's post; it never posts as you.

## Links

- Source (MIT): https://github.com/edycutjong/nightmarket
- The original game this is ported from: https://semalam.edycu.dev
- Built for Reddit's Game of the Day hackathon (2026)
