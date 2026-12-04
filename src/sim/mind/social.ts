/**
 * Layer 4, social: about ten times a day an agent looks around for people it knows. It reads what it was told (its
 * inbox), meets those of its band and its friends who are near (relations grow), and passes on one piece of news: a
 * place it knows that the friend does not, or knows a worse one for (a TELL intent, delivered by the commit).
 *
 * Reads other agents only through their public columns (position, `known`); writes only its own mind.
 */
import { TEST_BAND } from '../genesis';
import { Intents, NEEDS_SLOT, TELL } from '../intents';
import { NEEDS } from '../needs';
import { agentRandom } from '../random';
import { NONE, ownMind, placeDistance2, positionAt, RELATIONS, SOCIABILITY, TRAITS, type SimState } from '../state';
import { HOUR } from '../time';
import { befriend, drainInbox, MEM_MET, MEM_TOLD, relationOf, remember } from './memory';

/** Two agents closer than this meet, metres. */
export const MEET_RADIUS = 150;
/** Friends looked for besides the band. */
const FRIENDS = 6;
/** Hours between social thoughts, on average. */
const SOCIAL_EVERY = 2.4 * HOUR;
const SOCIAL_SALT = 0x736f6369;

export class Socializer {
  private readonly pos = new Float64Array(2);
  private readonly met = new Int32Array(TEST_BAND + FRIENDS);
  private agent = 0;
  private tau = 0;
  private x = 0;
  private z = 0;

  constructor(private readonly state: SimState) {}

  /** Agent `i`'s social thought at `tau`, standing at (x, z). May append one TELL to `out`. */
  socialize(i: number, tau: number, x: number, z: number, out: Intents): void {
    const s = this.state, a = s.agents, m = ownMind(s);
    this.agent = i; this.tau = tau; this.x = x; this.z = z;
    drainInbox(m, i, this.hear);

    // Whom to look for: the band, then the strongest friends outside it.
    let metN = 0;
    const band0 = a.band[i]! * TEST_BAND, band1 = Math.min(s.agentCount, band0 + TEST_BAND);
    for (let c = band0; c < band1; c++) if (c !== i && this.meets(c)) this.met[metN++] = c;
    const base = i * RELATIONS, n = m.relCount[i]!;
    for (let f = 0, taken = 0; f < n && taken < FRIENDS; f++) {
      const c = m.relId[base + f]!;
      if (c === NONE || a.band[c] === a.band[i] || m.relAffinity[base + f]! < 0.2) continue;
      taken++;
      if (this.meets(c)) this.met[metN++] = c;
    }
    const warmth = 0.02 + 0.03 * m.traits[i * TRAITS + SOCIABILITY]!;
    let closest = NONE, closestAff = -1;
    for (let q = 0; q < metN; q++) {
      const c = this.met[q]!;
      befriend(m, i, c, warmth, tau);
      remember(m, i, MEM_MET, c, tau, 0.05);
      const r = base + Math.max(0, relationOf(m, i, c));
      if (m.relAffinity[r]! > closestAff) { closestAff = m.relAffinity[r]!; closest = c; }
    }

    // News for the closest friend met: a place for some need that is nearer to them than the one they know.
    if (closest !== NONE) {
      positionAt(a, closest, tau, this.pos);
      const fx = this.pos[0]!, fz = this.pos[1]!;
      const start = Math.floor(agentRandom(s.seed ^ SOCIAL_SALT, i, m.socials[i]!, 1) * NEEDS);
      for (let d = 0; d < NEEDS; d++) {
        const k = (start + d) % NEEDS;
        const mine = m.planPlace[i * NEEDS + k] !== NONE ? m.planPlace[i * NEEDS + k]! : a.known[i * NEEDS + k]!;
        const theirs = a.known[closest * NEEDS + k]!;
        if (mine === NONE || mine === theirs) continue;
        if (theirs === NONE || placeDistance2(s.places, mine, fx, fz) < placeDistance2(s.places, theirs, fx, fz) * 0.8) {
          out.push(i, TELL, closest, mine * NEEDS_SLOT + k, tau);
          break;
        }
      }
    }
    const r = agentRandom(s.seed ^ SOCIAL_SALT, i, m.socials[i]!, 0);
    m.socials[i] = m.socials[i]! + 1;
    m.nextSocial[i] = tau + SOCIAL_EVERY * (0.5 + r);
  }

  /** Whether agent `c` is within MEET_RADIUS of the thinking agent now. */
  private meets(c: number): boolean {
    positionAt(this.state.agents, c, this.tau, this.pos);
    return (this.pos[0]! - this.x) ** 2 + (this.pos[1]! - this.z) ** 2 < MEET_RADIUS * MEET_RADIUS;
  }

  /** One message from the inbox: take the place if it beats what the agent has for that need. */
  private readonly hear = (sender: number, need: number, place: number): void => {
    const s = this.state, m = ownMind(s), i = this.agent;
    const have = m.heard[i * NEEDS + need] !== NONE ? m.heard[i * NEEDS + need]! : s.agents.known[i * NEEDS + need]!;
    if (have === NONE || placeDistance2(s.places, place, this.x, this.z) < placeDistance2(s.places, have, this.x, this.z)) m.heard[i * NEEDS + need] = place;
    befriend(m, i, sender, 0.03, this.tau);
    remember(m, i, MEM_TOLD, place, this.tau, 0.2);
  };
}
