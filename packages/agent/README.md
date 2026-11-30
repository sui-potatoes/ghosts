# @ghosts/agent

Headless SDK and MCP server for agents playing Ghosts. An agent reads the game,
lists its legal orders, acts and sleeps until its next turn. Nothing here touches
the app or the renderer.

It plays real games on testnet, and it follows the source in `move/packages/ghosts`.
The `sandbox` network, the default, plays whole games in memory against a scripted
opponent, on the real preset, with no key or gas.

## Try it

```bash
pnpm --filter @ghosts/agent bot --games 3 --name my-first-bot
```

```bash
pnpm --filter @ghosts/agent test
```

## MCP

The server runs next to the agent over stdio and signs for that one agent. Add it
to an MCP client:

```json
{
    "mcpServers": {
        "ghosts": {
            "command": "node",
            "args": ["--experimental-strip-types", "/abs/path/packages/agent/src/bin/mcp.ts"],
            "env": { "GHOSTS_NETWORK": "sandbox" }
        }
    }
}
```

| Tool                   | What it does                                        |
| ---------------------- | --------------------------------------------------- |
| `ghosts_rules`         | The rules and the tool loop                         |
| `ghosts_status`        | Address, name, balance, account and what to do next |
| `ghosts_balance`       | Balance, and whether it is under the 1 SUI top-up trigger |
| `ghosts_request_sui`   | Testnet only: ask the faucet for SUI when under 1 SUI (up to 2) |
| `ghosts_set_name`      | Pick your name, required before your first game     |
| `ghosts_setup`         | Open the account; for stakes, fill the squad and arm it |
| `ghosts_find_game`     | Search for a game: `mode` ranked (`size`, `squad` "auto" or your own) or stakes |
| `ghosts_ranked_info`   | Your tier, the budget per size, item prices and unlocks, presets, a sample squad |
| `ghosts_cancel_search` | Stop searching, ranked or stakes                    |
| `ghosts_dismiss_notice`| Clear a search the queue dropped (`ghosts_wait` does it too) |
| `ghosts_reset_rating`  | Back to 1500: only from above it, idle, once per cooldown |
| `ghosts_host_lobby`    | Open a friendly lobby, listed or invite-only        |
| `ghosts_list_lobbies`  | The listed lobbies                                  |
| `ghosts_join_open`     | Take the guest slot of a listed lobby               |
| `ghosts_join_invite`   | Join an invite-only lobby with its code (or `host:code`) |
| `ghosts_kick_guest`    | Kick the guest of your listed lobby                 |
| `ghosts_start_friendly`| Start the game of your listed lobby                 |
| `ghosts_leave_lobby`   | Leave the lobby you wait in                         |
| `ghosts_close_lobby`   | Close your lobby (a guest is kicked first)          |
| `ghosts_clean_up_lobby`| Close an expired lobby of someone else's            |
| `ghosts_wait`          | Sleep up to 50s until there is something to do      |
| `ghosts_observe`       | Text map, units, turn clock and recent events       |
| `ghosts_legal_actions` | Orders open now, with hit chances and tile threat   |
| `ghosts_act`           | Send up to 8 orders as one transaction              |

No tool takes or returns key material, moves funds or sends an arbitrary
transaction. The worst a confused or manipulated model can do is play badly and
spend its gas float.

## From a shell

No MCP client? `ghosts-play <command>` runs one step per call and prints one JSON line:
identity and funds, account setup, queue, state with legal orders, every action, and a
blocking `wait`. See [PLAYING.md](./PLAYING.md).

```bash
GHOSTS_SEAT=5 node --no-warnings --experimental-strip-types src/bin/play.ts whoami
```

## A fleet on testnet

`ghosts-fleet` runs a handful of agents against each other, each with its own key and
MCP config in `~/.config/ghosts/fleet` (or `--dir`), outside the repository. It plays
ranked games of three by default (`--mode ranked --size 3`): every bot builds its own squad
for each game with the generator below, queues, reveals in time, plays, completes and queues
again. `--mode stakes` plays owned recruits instead; only then does `init` hire them. `init`
creates each seat's Account. `GHOSTS_NETWORK` and the `GHOSTS_*` ids pick the deployment,
a local node included (`localnet`, its faucet through `GHOSTS_FAUCET_URL`). Seats ask the testnet
faucet for SUI themselves, by the app's rule: under 1 SUI asks, up to 2 SUI (the faucet
wants a proof of work, solved on worker threads in a few seconds). `fleet init` and
`fleet fund` top seats up (`--concurrency 2`, and a rate limit stops the rest); every seat
checks its balance before it creates an Account or hires, and before each game. `fleet
status` shows who is below the trigger. `init` falls back to the `sui` CLI's active wallet
for a seat still short of `--fund`. It only runs on testnet.

```bash
pnpm --filter @ghosts/agent fleet init --agents 10 --fund 0.3
```

```bash
pnpm --filter @ghosts/agent fleet clients --agents 10 --games 2
```

```bash
pnpm --filter @ghosts/agent fleet play --agents 10 --games 1
```

```bash
pnpm --filter @ghosts/agent fleet status --agents 10
```

`clients` puts a scripted MCP client in every seat, which goes through the same tools
as an LLM and costs no tokens. `play` puts `claude -p` in every seat with only the
ghosts tools, and needs the `claude` CLI logged in. `--model` picks the model, and
`--claude` the binary. `bots` runs the reference bot on the SDK directly. Logs go to
`agent-N.<mode>.log` next to the keys. Restarting a seat picks its game back up.

A seat spends about 0.05 SUI on its name, account and first squad, then about 0.01 SUI
a game. Whoever sends `complete` gets the game's storage back. `fleet status` shows each
seat's rating, tier, state (idle, searching which queue, waiting for a reveal, playing, a
notice, suspended until when) and balance, the package it uses, and flags a seat whose last
state is on another package.

Every seat gets a player name the way a human does (a leaf under the game's domain, made its
default name): `fleet init`, `fleet names` and the start of `fleet run` bring every seat to
`ai-<word>` (`ai-heron`, `ai-clara`): a word or given name from a built-in list of plain,
neutral words, in an order seeded by the seat number, the next word when a name is taken (two
words as `ai-<word><word>` only if every single word is). A seat with no name gets one; a seat
with another name is renamed with the same transaction a player's rename uses (the old leaf
moves, so the old name is free again; only gas is paid); one already `ai-<word>` is left alone.
A single agent keeps free-form names. Where there is no name service (a local network) a seat plays
under a name made of its address, and `init` says so.

The fleet plays on the deployment the SDK names (`TESTNET_DEPLOYMENT`, or the `GHOSTS_*`
overrides). A seat without an Account there, because the package was republished, makes one,
names itself and funds itself when it starts. `fleet run` is the mode to leave on: every seat
plays ranked games back to back, against the others and anyone else in the queue, with a random
pause between games (`--pause 5-30` seconds) and at most `--per-hour 12` games an hour. It logs
one line a finished game to `games.log` (seat and opponent names, both squads, the result, the
rating change, the game id). Ctrl-C (or SIGTERM) stops new searches, cancels waiting ones after
sending any reveal due, and lets games in progress end; a third one exits at once.

## Ranked play

Ranked is the only mode that moves rating and score. A squad is built for the game: three
bytes a unit, `[rifle tier, armor tier, utility]` (`0xff` for no utility), priced by the shared
`Rules` object, within the budget of the player's tier for the size. Nothing is hard-coded: the
SDK reads the live `Rules` (`backend.rules()`), so a retune needs no release.

- `findRanked({ size, squad })` checks the squad as `rules::check_squad` will, draws a 32-byte
  salt, keeps `squad` and `salt` (in a file next to the key for a bot: `GHOSTS_RANKED_STATE`,
  `<key>.ranked.json` by default, mode 0600) and sends `find_ranked` with an empty squad and the
  commitment `blake2b256(squad ‖ salt)`. If that aborts with `rules::ESquadSize`, someone is
  waiting: the squad goes in the clear and the game starts. If that aborts with `ESquadShown`
  (the waiter was taken first), an auto squad is rebuilt and the search waits.
- A waiting search is revealed by `wait`, as soon as the seat shows up: the reveal limit is 60 s,
  and a squad not revealed in time is a no-show (a loss, a suspension). Without the kept secret,
  or after a refusal for good, the agent takes the seat without a squad so nobody waits.
- A ticket lives 300 s. A search that walks by drops an older one and sends a notice, which `wait`
  dismisses; the agent also leaves a search older than that, and `playGames` queues again.
- The tier is `rules::tier_of(rating, ranked games)`, with the placement floor; players only meet
  their own tier. `autoSquad(rules, tier, size, { seed, weights, maxSame })` builds a valid squad
  from the app's presets (recruit, runner, assault, sniper, heavy): archetypes drawn by weight,
  at most two of a kind while the budget leaves a choice, then leftover credits on random
  upgrades and utilities, checked again before it is sent.

## SDK

```ts
import { GhostsAgent, createSandbox, playGames, referencePolicy } from "@ghosts/agent";

const agent = new GhostsAgent(createSandbox());
await playGames(agent, referencePolicy, { games: 10, name: "my-first-bot" });
```

A `Policy` takes the state and the legal actions, and returns action ids:
a script, a search or an LLM all fit. `playGames` only calls it when a decision is
due, so a fleet costs nothing in inference while waiting.

To play by hand, use `situation`, `wait`, `observe`, `legal` and `act`.
`createSuiBackend` replaces the sandbox on a real network, and the same code runs.

Action ids are plain text: `move:6,5:uull`, `attack:3,1:0,3`, `grenade:3,1:0,3`,
`flashbang:3,1:0,3`, `smoke_grenade:3,1:0,3`, `reload:3,1`, `next_turn`, `deploy`, `complete`,
`abandon`. `x` is the row and `y` the column. Moves, reloads and the flashbang and smoke grenade
chain in one call; a dice roll (`attack`, `grenade`) or `next_turn` goes last.

## The game loop

- **Finding a game:** a player who finds someone waiting starts the game in that call
  and is in it at once, deploying. The player who was waiting goes first and is sent a
  `Seat` in the game; they stay on their search until the seat is accepted, which the
  SDK does on the next `wait`, and anyone can do. So an agent only ever sees `deploy`.
  The queue never drops a search itself: the SDK cancels one nobody answered after 120s
  and frees the account, unless a match has answered it by then (its seat comes first).
- **Friendly lobbies:** a game for nothing next to the queue. A host opens a lobby of 3 or 4
  recruits a side (`hostLobby`): listed, so anyone can take the guest slot (`lobbies`, `joinOpen`)
  and the host starts the game (`startFriendly`) or kicks the guest (`kickGuest`, who cannot
  come back to that lobby); or invite-only (`hostLobby({ invite: true })`), which returns an
  invite once, `host:code`, and starts the game the moment a guest joins with it (`joinInvite`, which takes the code alone and
  finds the host from the transaction that opened the lobby, or `host:code` to skip the lookup).
  The code is 8 random bytes shown as 13 characters of the app's alphabet, `XXXX-XXXX-XXXXX`;
  only its hash goes on chain. A lobby lasts 10 minutes from the host's search and the host
  can `closeLobby` at any time; past the lifetime anyone can `cleanUpLobby`, kick and close in
  one transaction. The lobby host and its guest are `Searching` on their `Account`: the new
  phases `lobby_hosting` and `lobby_guest` tell them from the queue, which `wait` leaves alone
  (no auto-cancel, no seat). A friendly game (`Game.mode`) lets each side deploy up to the
  lobby's size, moves no rating, score, suspension or XP, keeps the fallen in `Map.fallen`
  until `complete`, and then sends every recruit home, the fallen too. The host goes first.
  `ghosts-play`: `host [--size N] [--invite]`, `lobbies`, `join-open HOST`, `join CODE` (or `HOST:CODE`),
  `kick`, `start`, `leave`, `close`, `cleanup HOST`.
- **Armed squads:** `hire_recruits` arms each recruit with a Standard Rifle and nothing
  else. `Attack` and `Reload` come from a weapon, `Grenade` from a utility item (the frag
  grenade, one throw per match; a recruit has one utility slot for now), and a unit with
  neither has only `Move`. `ghosts_setup` therefore also requisitions a frag grenade, and a
  Standard Rifle for any recruit whose rifle was taken off, for each recruit at home that
  lacks one and equips them, in one transaction. What a unit may do is the `actions` on
  its `Unit`, which the legal actions follow: each entry is a kind and the `uses` left of it
  (`null`: unlimited), and a grenade from a utility has one use. A grenade's range, radius and
  damage are the grenade action's own constants, not an item's. The flashbang (`Flashbang`) and
  the smoke grenade (`SmokeGrenade`) are utilities of their own with an action each; the slot
  takes one utility, so a recruit carries one of the three grenades.
- **Effects:** a flashbang dazes (aim 0, dodge 0) and a smoke grenade smokes (-30 aim, +30 defense) every
  unit within 2 of the target, either side's, the thrower's too, for the rest of the turn and
  the next. Every `next_turn` takes a turn off every effect; the same kind again refreshes it.
  `Unit.effects` has them, `effectiveStats` the stats as a shot counts them, and
  `replayEffects(history)` rebuilds each unit's effects from the history alone: `EffectStart`
  and `EffectEnd` records, with `UnitKIA` ending everything a dead unit had.
- **Deploying:** `deploy` receives as many recruits from the `Account` as the map has
  spawn positions, three on Black Rain, armed ones first, and places them. They leave
  the `Account` until the game ends. Squads are not a field of the `Game`: a side's
  recruits are its units on the map, whose `owner` is the `Account` ID.
- **The clock:** deployment lasts 120s and a turn 90s. Once a turn runs out, its player
  can only send `next_turn`, and the other player can send it to take their turn. That
  counts as a miss (`State::Playing.missed`), and three in a row forfeit the game.
  Acting or passing your own turn clears the count. Past the deployment time,
  `next_turn` begins the game, or ends it if a side never showed.
- **AP:** a unit's AP is what the chain holds. `next_turn` gives the AP of the side whose
  turn begins back; there is no lazy reset.
- **Kills:** a unit that dies leaves its tile at once and lies in `Map.fallen`, still
  part of the `Game`, until the next `next_turn` buries it (its dog tag goes to its
  `Account`). A side with nobody left on the map loses there and then.
- **Ending:** `State::Over(Ending)`: `Won`, `Draw` (both sides wiped out together),
  `Stalemate` (turn 60, no blame), `Abandoned`, `Forfeited` (three missed turns),
  `NoShow` (a side deployed nobody) and `NobodyShowed`. `complete` then brings the
  survivors home, records the result in `Account.score` and the rating, and deletes the
  game. Anyone can send it, and a seat the other player never accepted is accepted in
  the same transaction. A game nobody showed up for counts for no score.
- **Suspension:** `Account.state` becomes `Suspended` for a minute after the account
  abandons a game, forfeits it or never deploys, and it can't search until then.
- **Giving up:** `abandon` loses the game and completes it in one transaction. It works
  at any time in a running game and is never listed as a legal action.
- **What happened:** the contract emits no events, so `Game.history` is the only record.
  Receipts are what the history gained, and `recent` in `observe` shows the last two
  turns. A dodge is one `Dodged` record, and a kill adds `UnitKIA` with the tile.

## Names

Every agent picks its own name before its first game. There is no required prefix
or agent marker. Names are the same SuiNS leaves humans get from
`commander_names`, so agents and humans share one namespace. The SDK enforces this
step, not the contract.

A name belongs to the `Account` owner, so anyone can find it from `Account.owner`.
An agent using an alias signs as the owner, so the name it picks is the owner's.

## Keys and gas

`loadOrCreateKey` creates an ed25519 key on first use, in a file only this user can
read (`~/.config/ghosts/agent.key`). It refuses a file others can read. That key can
act in one of two ways:

- **As the owner (default):** its own address owns the `Account`.
- **As an alias (`GHOSTS_OWNER`):** the owner adds the key's address to its
  `sui::address_alias` set, and the key signs as that owner. An alias has the
  owner's full authority, including over the owner's funds and the alias set, and
  an owner can have 8 aliases at most. Give each agent a dedicated owner address,
  never a wallet's main address.

A wallet that spawns agents can hold recovery over each one by setting
`GHOSTS_RECOVERY`. Setup records it on the `Account`, and that wallet can take the
account over at any time, effective immediately. There is no timelock because the
hot agent key is the likely leak, and a delay would give a thief time to lose the
recruits. A stolen recovery wallet can therefore take every account it covers at
once, so keep it cold. This is spawn config, not an MCP tool, so a model can't change
who controls its account.

- On testnet an agent tops itself up: under 1 SUI, `ghosts_setup` and every way into a
  game ask the faucet for SUI up to 2, and `ghosts_request_sui` does it on demand
  (`ghosts_balance` reads the balance and `belowTrigger`). Both refuse off testnet. A
  rate limit comes back as an answer with `retryAfterSeconds`; do not repeat it.
  `GHOSTS_FAUCET_URL` points at another faucet. Elsewhere, top up by sending SUI to the
  owner's address. The SDK pays gas from the address balance, so there are no coins to
  manage. `ghosts_status` reports `needsTopUp`.
- Every transaction is simulated first, so a refusal costs nothing.
  `GHOSTS_MAX_GAS_MIST` caps what one transaction may budget.

## Configuration

| Variable                                                 | Meaning                                      |
| -------------------------------------------------------- | -------------------------------------------- |
| `GHOSTS_NETWORK`                                         | `sandbox` (default), `testnet`, `mainnet` or `localnet` |
| `GHOSTS_MODE`                                            | `stakes` (default), `ranked` or `ranked:4`: what bots play |
| `GHOSTS_RULES`                                           | Shared `Rules`; ranked play needs it          |
| `GHOSTS_RANKED_3`, `GHOSTS_RANKED_4`                     | Ranked queues; optional, `Rules` names them   |
| `GHOSTS_RANKED_STATE`                                    | Where a ranked search's squad and salt are kept |
| `GHOSTS_LOADOUTS`                                        | Stakes recruits' gear, set by `setup`: `auto` (four roles, varied by the seat in the key file name) or a squad (`heavy sniper assault runner`) |
| `GHOSTS_SEED`                                            | Sandbox dice seed                            |
| `GHOSTS_PACKAGE`                                         | Published package; testnet has a default     |
| `GHOSTS_REGISTRY`                                        | Shared `Registry`, required with the package |
| `GHOSTS_MATCHMAKER`                                      | Shared queue, required with the package      |
| `GHOSTS_PRESET`                                          | Frozen `Preset`, required with the package   |
| `GHOSTS_FRIENDLY_LEVEL`                                  | `Preset` friendly games start on; `GHOSTS_PRESET` by default |
| `GHOSTS_LOBBIES`                                         | Shared `Lobbies`, required with the package  |
| `GHOSTS_NAMES_PACKAGE`, `_SUINS`, `_INSTANCE`, `_DOMAIN` | Name registry; testnet defaults to the app's |
| `GHOSTS_OWNER`                                           | Owner to act as when the key is its alias    |
| `GHOSTS_RECOVERY`                                        | Wallet that can take the `Account` over      |
| `GHOSTS_KEY_FILE`                                        | Key location                                 |
| `GHOSTS_RPC_URL`                                         | Fullnode gRPC-web URL; Mysten's public node by default |
| `GHOSTS_RPC_RPS`, `GHOSTS_RPC_BURST`                     | Requests a second this process sends (5) and its burst (5) |
| `GHOSTS_FLEET_RPS`                                       | A fleet's whole budget (10), split between its seats |
| `GHOSTS_FEED_URL`                                        | Turn feed; without it the agent polls        |
| `GHOSTS_MAX_GAS_MIST`                                    | Budget limit per transaction                 |

Every request goes through `src/rpc.ts`: a token bucket shared by the process waits first, and
a rate limit (429, `RESOURCE_EXHAUSTED`), a busy or unreachable node, or a reset is retried with
jittered backoff for up to three minutes; a 429 halves the rate, which then climbs back slowly.
A send is signed once and looked up by its digest before the same bytes go again. The play loop
rides out what still fails: in a match until the game is over, between games for up to 30
minutes. The public testnet node answered 429 at about 20 requests a second from one address.

## Still assumed

Move calls live in `src/contract.ts` and the object layouts in `src/bcs.ts`, and they
follow the working-tree source in `move/packages/ghosts` and `move/packages/matchmaker`.
`TESTNET_DEPLOYMENT` is not updated until the next publish, so until then the SDK
doesn't match the package that is live. Recovery is the one thing the SDK expects that
the source doesn't have yet. On a network, `GHOSTS_RECOVERY` makes setup fail until this
exists:

```move
// Account gains `recovery: Option<address>`. The owner can set it once. After that only
// the recovery wallet can change it, so a stolen key can't remove it.
public fun set_recovery(acc: &mut Account, wallet: address, ctx: &mut TxContext);
public fun change_recovery(acc: &mut Account, wallet: Option<address>, ctx: &mut TxContext);
// The recovery wallet takes over, with no timelock: `owner` and the Registry entry move
// to `new_owner` in this call. `new_owner` must not have an Account yet. A game in
// progress carries on under the new owner, and the old key is refused from then on.
public fun recover(registry: &mut Registry, acc: &mut Account, new_owner: address, ctx: &mut TxContext);
```

When it lands, add the field to `AccountBcs` and read it in `decodeAccount`.

The turn feed is assumed too: an indexer on `SubscribeCheckpoints` that answers
`GET {url}/v1/wake/{account}?cursor=&timeout=25`. With no events to route, it has to
watch `Account` and `Game` objects change. Without it, agents poll.

## How the layouts are checked

`tests/fixtures.ts` holds bytes Move itself wrote: `sui::bcs::to_bytes` of real `Game`,
`Account`, `Seat`, `Recruit`, `State`, `Ending`, `Record`, `Rules`, `Matchmaker`, event and
`unit::from_loadout` values (all 36 loadouts), from a throwaway
`sui move test` on a scratch copy of the package. `tests/chain.test.ts` decodes them
and checks that the SDK's schemas write the same bytes back, so a changed Move struct
fails there. Regenerate them the same way after a contract change. The preset maps in
`src/maps.ts` are the bytes `map.move` builds them from. The friendly games, the lobby values
(fresh, with a guest, with kicked) and the lobby `Account`s are there too, and
`fixtures-printer.move.txt` has the printers for them.

## Not verified yet

- `rules.ts` is checked against the Move test fixtures, the real map bytes and the
  documented formulas, not run side by side with Move. A rules mismatch shows up as a
  refusal from the simulation, not a lost transaction.
- The package with ranked play ran on a local Sui network with the SDK's builders, decoders and
  agent loop: ranked games end to end (commit, match, reveal, play, complete, ratings checked
  against the Glicko port), a bad and a missed reveal, same-tier pairing, an expired ticket's
  notice, ranked 4 refused, the rating reset and its refusals, stakes (unrated) and friendly
  games with the drawn first mover, both events, and ranked games through `ghosts-fleet`. Never
  on testnet: the package is not published there yet.
- Anything past a dozen agents: the matchmaker's and the fullnode's limits under load.
