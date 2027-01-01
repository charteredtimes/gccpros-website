// =====================================================================
// research-engage  ·  standalone Supabase Edge Function (new, touches nothing else)
// ---------------------------------------------------------------------
// Backs the GCC research page: the vote-before-you-see-results poll, the three-tier comment
// thread, reader-proposed discussions, and the notify lists for forthcoming reports.
//
// Deliberately a SEPARATE function rather than new actions inside gccpros-api: that one also
// carries Razorpay verification, Firebase auth and CV upload, and a feature addition is not
// worth putting those at risk. Nothing here writes to any pre-existing table.
//
// THE RULE THIS FUNCTION EXISTS TO ENFORCE: a reader sees the result of a question only after
// answering that question. The gate is per question, not per page, and it is applied on the
// server. "bootstrap" never returns a figure for a question the caller has not voted on, so
// the answers cannot be read out of the network tab.
//
// Identity, three tiers, in descending trust:
//   member      - an existing /data login. Firebase ID token, signature verified against
//                 Google's published keys. Comments post live.
//   participant - quick profile: name, email, LinkedIn URL. Holds an opaque token. First
//                 comment is moderated, then they post live.
//   guest       - a name only, plus a browser-generated token. Always moderated.
// The tier therefore decides SPEED, not access, which makes the moderation queue a reason to
// make a profile rather than a wall.
//
// Env (all already set for the other functions): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
// GCP_ADMIN_KEY. Optional: IP_SALT, FIREBASE_PROJECT_ID.
// =====================================================================
import * as jose from "npm:jose@5";

const SUPA_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPA_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ADMIN_KEY = Deno.env.get("GCP_ADMIN_KEY") ?? "";
const IP_SALT = Deno.env.get("IP_SALT") ?? "gccpros-research-engage";
const FB_PROJECT = Deno.env.get("FIREBASE_PROJECT_ID") ?? "gccpros-9aadb";

const POLL_KEY = "gcc-leaders-2026";
// The two discussions the site ships with. Reader-proposed ones live in research_threads and
// become valid only once a moderator approves them: see threadOk().
const THREADS = new Set(["gcc-leaders-2026", "us-policy-2027"]);
/* One key per thing a reader can be notified about. They are separate keys rather than one
   shared "notify me" bucket because research_notify is unique on (study_key, email): with a
   single key, subscribing to the podcast would silently swallow a later report signup. */
const STUDIES = new Set([
  "us-policy-2027",
  "global-gcc-report-2026",
  "gcc-podcast-2027",
]);

const CORS = {
  "Access-Control-Allow-Origin": "https://www.gccpros.com",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-admin-key, x-client-info",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json", ...CORS } });
const clean = (v: unknown, max = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const ipOf = (r: Request) => (r.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();

async function hashIp(ip: string): Promise<string> {
  if (!ip) return "";
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(IP_SALT + "|" + ip));
  return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function supa(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
  return await fetch(SUPA_URL.replace(/\/+$/, "") + path, {
    method,
    headers: { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, "Content-Type": "application/json", ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const rows = async (path: string) => {
  const r = await supa("GET", path);
  return r.ok ? await r.json() : [];
};

// ---------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------
const JWKS = jose.createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

type Ident = {
  kind: "member" | "participant" | "guest";
  firebase_uid: string | null;
  participant_id: string | null;
  display_name: string;
  guest_token: string | null;
  blocked: boolean;
};

/* A Firebase ID token is verified against Google's published keys, so a uid cannot simply be
   asserted by the caller. Anything that fails verification falls back to a lower tier rather
   than erroring: the reader still gets to vote, just not as a member. */
async function resolveIdentity(b: any): Promise<Ident> {
  const out: Ident = { kind: "guest", firebase_uid: null, participant_id: null, display_name: "", guest_token: null, blocked: false };

  const idToken = clean(b?.idToken, 4000);
  if (idToken) {
    try {
      const { payload } = await jose.jwtVerify(idToken, JWKS, {
        issuer: "https://securetoken.google.com/" + FB_PROJECT,
        audience: FB_PROJECT,
      });
      const uid = String(payload.sub ?? "");
      if (uid) {
        const u = await rows(`/rest/v1/users?select=firebase_uid,full_name,email,blacklisted&firebase_uid=eq.${encodeURIComponent(uid)}`);
        if (u[0]) {
          out.kind = "member";
          out.firebase_uid = uid;
          out.display_name = clean(u[0].full_name, 80) || clean(String(u[0].email ?? "").split("@")[0], 80);
          out.blocked = !!u[0].blacklisted;
          return out;
        }
      }
    } catch (_) { /* expired or forged: drop to a lower tier, do not fail the request */ }
  }

  const pToken = clean(b?.participantToken, 120);
  if (pToken) {
    const p = await rows(`/rest/v1/research_participants?select=id,display_name,blocked&token=eq.${encodeURIComponent(pToken)}`);
    if (p[0]) {
      out.kind = "participant";
      out.participant_id = p[0].id;
      out.display_name = clean(p[0].display_name, 80);
      out.blocked = !!p[0].blocked;
      return out;
    }
  }

  out.guest_token = clean(b?.guestToken, 120) || null;
  out.display_name = clean(b?.displayName, 80);
  return out;
}

/* The filter that identifies this person's own votes, per tier. */
function voteFilter(id: Ident): string | null {
  if (id.kind === "member") return `firebase_uid=eq.${encodeURIComponent(id.firebase_uid!)}`;
  if (id.kind === "participant") return `participant_id=eq.${encodeURIComponent(id.participant_id!)}`;
  if (id.guest_token) return `voter_token=eq.${encodeURIComponent(id.guest_token)}`;
  return null;
}

async function myVotes(id: Ident): Promise<Record<string, string>> {
  const f = voteFilter(id);
  if (!f) return {};
  const v = await rows(`/rest/v1/research_poll_votes?select=question_id,option_key&${f}&limit=500`);
  const map: Record<string, string> = {};
  for (const r of v) map[r.question_id] = r.option_key;
  return map;
}

/* A thread key is valid if it is one of the two the site ships with, or a reader-proposed one
   a moderator has approved. Pending and rejected topics are refused here, which is what stops
   an unreviewed topic from quietly collecting replies while it waits. */
async function threadOk(key: string): Promise<boolean> {
  if (THREADS.has(key)) return true;
  if (!/^[a-z0-9-]{3,48}$/.test(key)) return false;
  const r = await rows(`/rest/v1/research_threads?select=id&thread_key=eq.${encodeURIComponent(key)}&status=eq.approved&limit=1`);
  return !!r[0];
}

function slugify(s: string): string {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "topic";
}

// ---------------------------------------------------------------------
// Results for one question. Only ever called once the gate has been passed.
// ---------------------------------------------------------------------
async function resultsFor(questionId: string, mine: string | undefined) {
  const q = (await rows(`/rest/v1/research_poll_questions?select=id,question,options,baseline_label,baseline_sample&id=eq.${questionId}`))[0];
  if (!q) return null;

  const base = await rows(`/rest/v1/research_poll_baseline?select=option_key,share_pct&question_id=eq.${questionId}`);
  const votes = await rows(`/rest/v1/research_poll_votes?select=option_key&question_id=eq.${questionId}&limit=20000`);

  const basePct: Record<string, number> = {};
  for (const r of base) basePct[r.option_key] = Number(r.share_pct);

  const tally: Record<string, number> = {};
  for (const v of votes) tally[v.option_key] = (tally[v.option_key] ?? 0) + 1;
  const liveTotal = votes.length;

  const options = (q.options as any[]).map((o) => ({
    key: o.key,
    label: o.label,
    // the leaders' share. Per-option respondent counts are never sent to the browser.
    baseline_pct: basePct[o.key] ?? 0,
    live_votes: tally[o.key] ?? 0,
    live_pct: liveTotal ? Math.round(((tally[o.key] ?? 0) * 100) / liveTotal) : 0,
  }));

  return {
    question_id: q.id,
    question: q.question,
    baseline_label: q.baseline_label,
    baseline_sample: q.baseline_sample,
    options,
    live_total: liveTotal,
    your_choice: mine ?? null,
  };
}

// ---------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------

/* One round trip for a page load: every question, the reader's own answers, and results ONLY
   for the questions they have already answered. */
async function handleBootstrap(b: any): Promise<Response> {
  const id = await resolveIdentity(b);
  const qs = await rows(`/rest/v1/research_poll_questions?select=id,position,question,options,baseline_label,baseline_sample,category,active&poll_key=eq.${POLL_KEY}&active=is.true&order=position.asc`);
  const mine = await myVotes(id);

  const out = [];
  for (const q of qs) {
    const voted = Object.prototype.hasOwnProperty.call(mine, q.id);
    out.push({
      question_id: q.id,
      position: q.position,
      question: q.question,
      baseline_label: q.baseline_label,
      /* The subject group the page filters by. It replaced a filter on the summit city, which
         told a reader nothing about what a question was about. Null is tolerated: an
         unclassified question simply falls outside every group but All. */
      category: q.category ?? null,
      // labels only until they have voted; no figure of any kind crosses the wire
      options: (q.options as any[]).map((o) => ({ key: o.key, label: o.label })),
      voted,
      your_choice: voted ? mine[q.id] : null,
      results: voted ? await resultsFor(q.id, mine[q.id]) : null,
    });
  }

  return json({
    status: "ok",
    identity: { kind: id.kind, display_name: id.display_name, blocked: id.blocked },
    answered: Object.keys(mine).length,
    total: qs.length,
    questions: out,
  });
}

async function handleVote(b: any, req: Request): Promise<Response> {
  const id = await resolveIdentity(b);
  if (id.blocked) return json({ error: "blocked", message: "This account cannot vote." }, 403);

  const questionId = clean(b?.question_id, 40);
  const optionKey = clean(b?.option_key, 8);
  if (!/^[0-9a-f-]{36}$/.test(questionId)) return json({ error: "bad_question" }, 400);

  const q = (await rows(`/rest/v1/research_poll_questions?select=id,options,active&id=eq.${questionId}`))[0];
  if (!q || q.active !== true) return json({ error: "bad_question" }, 404);
  if (!(q.options as any[]).some((o) => o.key === optionKey)) return json({ error: "bad_option" }, 400);

  // A guest with no token cannot be counted once, so one is issued and returned for reuse.
  let guestToken = id.guest_token;
  if (id.kind === "guest" && !guestToken) {
    guestToken = crypto.randomUUID().replace(/-/g, "");
    id.guest_token = guestToken;
  }

  const row: Record<string, unknown> = {
    question_id: questionId,
    option_key: optionKey,
    voter_kind: id.kind,
    firebase_uid: id.kind === "member" ? id.firebase_uid : null,
    participant_id: id.kind === "participant" ? id.participant_id : null,
    voter_token: id.kind === "guest" ? guestToken : null,
    ip_hash: await hashIp(ipOf(req)),
  };

  /* The unique indexes make one vote per person per question the database's job. A repeat is
     not an error: the reader simply sees the result they already earned. */
  await supa("POST", "/rest/v1/research_poll_votes", row, { Prefer: "return=minimal" });

  const mine = await myVotes(id);
  const results = await resultsFor(questionId, mine[questionId]);
  return json({ status: "ok", guestToken, results });
}

/* Results on their own, for a reader who has already voted. Refuses otherwise, which is what
   keeps the gate honest even if the page is bypassed. */
async function handleResults(b: any): Promise<Response> {
  const id = await resolveIdentity(b);
  const questionId = clean(b?.question_id, 40);
  if (!/^[0-9a-f-]{36}$/.test(questionId)) return json({ error: "bad_question" }, 400);

  const mine = await myVotes(id);
  if (!Object.prototype.hasOwnProperty.call(mine, questionId)) {
    return json({ error: "vote_first", message: "Answer this question to see how GCC leaders answered it." }, 403);
  }
  const results = await resultsFor(questionId, mine[questionId]);
  if (!results) return json({ error: "bad_question" }, 404);
  return json({ status: "ok", results });
}

/* Quick profile: name, email, LinkedIn URL. Returns an opaque token the browser keeps, so
   there is no password to set and nothing to remember. */
async function handleSignup(b: any, req: Request): Promise<Response> {
  if (clean(b?.website)) return json({ status: "ok" }); // honeypot

  const name = clean(b?.display_name ?? b?.name, 80);
  const email = clean(b?.email, 200).toLowerCase();
  let li = clean(b?.linkedin ?? b?.linkedin_url, 300);

  const errors: Record<string, string> = {};
  if (name.length < 2 || !/[A-Za-z]/.test(name)) errors.display_name = "Enter your name.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = "Enter a valid email address.";

  // Accept the forms people actually paste, then normalise to the canonical profile URL.
  li = li.replace(/^@/, "").trim();
  if (/^(www\.)?linkedin\.com/i.test(li)) li = "https://" + li.replace(/^www\./i, "");
  if (/^[A-Za-z0-9._-]+$/.test(li) && li.length > 2) li = "https://www.linkedin.com/in/" + li;
  li = li.replace(/\?.*$/, "").replace(/#.*$/, "").replace(/\/+$/, "");
  const m = /^https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/(in|pub)\/([^/?#]+)$/i.exec(li);
  if (!m) errors.linkedin = "Enter your LinkedIn profile URL, for example linkedin.com/in/your-name.";
  else li = "https://www.linkedin.com/" + m[2].toLowerCase() + "/" + m[3];

  if (Object.keys(errors).length) return json({ error: "validation_failed", errors }, 400);

  const existing = await rows(`/rest/v1/research_participants?select=id,token,blocked&email=eq.${encodeURIComponent(email)}`);
  if (existing[0]) {
    if (existing[0].blocked) return json({ error: "blocked", message: "This profile cannot post." }, 403);
    // Returning visitor on a new device: hand back the same profile rather than a duplicate.
    return json({ status: "ok", participantToken: existing[0].token, display_name: name, returning: true });
  }

  const ins = await supa("POST", "/rest/v1/research_participants",
    { display_name: name, email, linkedin_url: li, ip_hash: await hashIp(ipOf(req)) },
    { Prefer: "return=representation" });
  if (!ins.ok) return json({ error: "save_failed", message: "We could not create your profile. Please try again." }, 502);
  const created = (await ins.json())[0];
  return json({ status: "ok", participantToken: created.token, display_name: name, returning: false });
}

async function handleComments(b: any, url: URL): Promise<Response> {
  const thread = clean(b?.thread_key ?? url.searchParams.get("thread"), 48);
  if (!await threadOk(thread)) return json({ error: "bad_thread" }, 400);

  const list = await rows(`/rest/v1/research_comments?select=id,parent_id,author_kind,display_name,body,upvotes,created_at&thread_key=eq.${thread}&status=eq.approved&order=created_at.asc&limit=500`);
  return json({ status: "ok", thread_key: thread, comments: list });
}

async function handleComment(b: any, req: Request): Promise<Response> {
  if (clean(b?.website)) return json({ status: "ok", moderated: true }); // honeypot

  const id = await resolveIdentity(b);
  if (id.blocked) return json({ error: "blocked", message: "This account cannot post." }, 403);

  const thread = clean(b?.thread_key, 48);
  if (!await threadOk(thread)) return json({ error: "bad_thread" }, 400);

  const body = String(b?.body ?? "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 4000);
  const name = clean(b?.display_name, 80) || id.display_name;
  if (body.length < 2) return json({ error: "validation_failed", errors: { body: "Write something first." } }, 400);
  if (name.length < 2) return json({ error: "validation_failed", errors: { display_name: "Enter your name." } }, 400);

  const ipHash = await hashIp(ipOf(req));

  // Abuse brake: at most 5 comments per address per 10 minutes.
  if (ipHash) {
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const r = await supa("GET", `/rest/v1/research_comments?select=id&ip_hash=eq.${ipHash}&created_at=gte.${since}`,
      undefined, { Prefer: "count=exact", Range: "0-0" });
    const n = parseInt((r.headers.get("content-range") ?? "*/0").split("/")[1] || "0", 10);
    if (n >= 5) return json({ error: "rate_limited", message: "Too many comments just now. Try again in a few minutes." }, 429);
  }

  /* The ladder. A member with a /data login posts live. A quick profile is moderated once and
     then posts live. A guest is always moderated. The fastest way to be heard is therefore to
     make a profile, which is the behaviour this page is trying to encourage. */
  let status = "pending";
  if (id.kind === "member") status = "approved";
  else if (id.kind === "participant") {
    const prior = await supa("GET", `/rest/v1/research_comments?select=id&participant_id=eq.${id.participant_id}&status=eq.approved`,
      undefined, { Prefer: "count=exact", Range: "0-0" });
    const n = parseInt((prior.headers.get("content-range") ?? "*/0").split("/")[1] || "0", 10);
    if (n >= 1) status = "approved";
  }

  let parentId: string | null = clean(b?.parent_id, 40) || null;
  if (parentId && !/^[0-9a-f-]{36}$/.test(parentId)) parentId = null;
  if (parentId) {
    const p = await rows(`/rest/v1/research_comments?select=id&id=eq.${parentId}&thread_key=eq.${thread}&status=eq.approved`);
    if (!p[0]) parentId = null;
  }

  const row = {
    thread_key: thread,
    parent_id: parentId,
    author_kind: id.kind,
    firebase_uid: id.kind === "member" ? id.firebase_uid : null,
    participant_id: id.kind === "participant" ? id.participant_id : null,
    display_name: name,
    body,
    status,
    ip_hash: ipHash,
    user_agent: clean(req.headers.get("user-agent"), 400),
  };
  const ins = await supa("POST", "/rest/v1/research_comments", row, { Prefer: "return=representation" });
  if (!ins.ok) return json({ error: "save_failed", message: "We could not post that. Please try again." }, 502);

  const created = (await ins.json())[0];
  return json({
    status: "ok",
    moderated: status === "pending",
    comment: status === "approved"
      ? { id: created.id, parent_id: created.parent_id, author_kind: created.author_kind, display_name: created.display_name, body: created.body, upvotes: 0, created_at: created.created_at }
      : null,
    message: status === "pending"
      ? "Thanks. Your comment is with the moderator and will appear shortly."
      : "Posted.",
  });
}

// ---------------------------------------------------------------------
// Reader-proposed discussions
// ---------------------------------------------------------------------

/* Anyone may propose a discussion, at any tier, but every proposal waits for a moderator
   without exception, members included. A comment is one voice in an existing conversation; a
   new topic sets the agenda for the page, so it gets read first. */
async function handleProposeThread(b: any, req: Request): Promise<Response> {
  if (clean(b?.website)) return json({ status: "ok", moderated: true }); // honeypot

  const id = await resolveIdentity(b);
  if (id.blocked) return json({ error: "blocked", message: "This account cannot start a discussion." }, 403);

  const title = clean(b?.title, 140);
  const body = String(b?.body ?? "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 2000);
  const name = clean(b?.display_name, 80) || id.display_name;

  const errors: Record<string, string> = {};
  if (title.length < 8) errors.title = "Give the discussion a title of at least 8 characters.";
  if (name.length < 2) errors.display_name = "Enter your name.";
  if (Object.keys(errors).length) return json({ error: "validation_failed", errors }, 400);

  const ipHash = await hashIp(ipOf(req));

  // Two proposals per address per hour. A topic costs a moderator more than a comment does.
  if (ipHash) {
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const r = await supa("GET", `/rest/v1/research_threads?select=id&ip_hash=eq.${ipHash}&created_at=gte.${since}`,
      undefined, { Prefer: "count=exact", Range: "0-0" });
    const n = parseInt((r.headers.get("content-range") ?? "*/0").split("/")[1] || "0", 10);
    if (n >= 2) return json({ error: "rate_limited", message: "You have already proposed two discussions this hour. Try again later." }, 429);
  }

  // thread_key is unique, so a clashing slug gets a short suffix rather than failing.
  let key = slugify(title);
  if (THREADS.has(key)) key = key + "-" + Math.random().toString(36).slice(2, 6);
  const clash = await rows(`/rest/v1/research_threads?select=id&thread_key=eq.${encodeURIComponent(key)}&limit=1`);
  if (clash[0]) key = key.slice(0, 40) + "-" + Math.random().toString(36).slice(2, 6);

  const ins = await supa("POST", "/rest/v1/research_threads", {
    thread_key: key,
    title,
    body,
    author_kind: id.kind,
    display_name: name,
    firebase_uid: id.kind === "member" ? id.firebase_uid : null,
    participant_id: id.kind === "participant" ? id.participant_id : null,
    status: "pending",
    ip_hash: ipHash,
  }, { Prefer: "return=representation" });
  if (!ins.ok) return json({ error: "save_failed", message: "We could not save that. Please try again." }, 502);

  return json({
    status: "ok",
    moderated: true,
    thread_key: key,
    message: "Thanks. A moderator will read your discussion before it opens for comments.",
  });
}

/* The approved discussions, with the number of comments on each, for the page to list. */
async function handleThreads(): Promise<Response> {
  const list = await rows("/rest/v1/research_threads?select=thread_key,title,body,display_name,author_kind,created_at&status=eq.approved&order=created_at.desc&limit=200");
  const cs = await rows("/rest/v1/research_comments?select=thread_key&status=eq.approved&limit=20000");
  const counts: Record<string, number> = {};
  for (const c of cs) counts[c.thread_key] = (counts[c.thread_key] ?? 0) + 1;
  return json({
    status: "ok",
    threads: list.map((t: any) => ({ ...t, comments: counts[t.thread_key] ?? 0 })),
  });
}

async function handleAdminThreads(req: Request, url: URL): Promise<Response> {
  if (!adminOk(req)) return json({ error: "unauthorized" }, 401);
  const st = clean(url.searchParams.get("status"), 20) || "pending";
  const list = await rows(`/rest/v1/research_threads?select=*&status=eq.${st}&order=created_at.desc&limit=500`);
  return json({ status: "ok", rows: list });
}

async function handleAdminThreadModerate(b: any, req: Request): Promise<Response> {
  if (!adminOk(req)) return json({ error: "unauthorized" }, 401);
  const ids: string[] = Array.isArray(b?.ids) ? b.ids.filter((x: unknown) => /^[0-9a-f-]{36}$/.test(String(x))) : [];
  const decision = clean(b?.decision, 20);
  if (!ids.length) return json({ error: "no_ids" }, 400);
  if (!["approved", "rejected", "hidden", "pending"].includes(decision)) return json({ error: "bad_decision" }, 400);

  const r = await supa("PATCH", `/rest/v1/research_threads?id=in.(${ids.join(",")})`, {
    status: decision,
    decision_notes: clean(b?.notes, 400),
    decided_by: clean(b?.by, 80) || "admin",
    decided_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, { Prefer: "return=minimal" });
  if (!r.ok) return json({ error: "save_failed" }, 502);
  return json({ status: "ok", updated: ids.length, decision });
}

async function handleNotify(b: any, req: Request): Promise<Response> {
  if (clean(b?.website)) return json({ status: "ok" }); // honeypot
  const study = clean(b?.study_key, 40);
  if (!STUDIES.has(study)) return json({ error: "bad_study" }, 400);
  const email = clean(b?.email, 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return json({ error: "validation_failed", errors: { email: "Enter a valid email address." } }, 400);
  }
  await supa("POST", "/rest/v1/research_notify?on_conflict=study_key,email",
    { study_key: study, email, display_name: clean(b?.display_name, 80), source: clean(b?.source, 60), ip_hash: await hashIp(ipOf(req)) },
    { Prefer: "resolution=merge-duplicates,return=minimal" });
  return json({ status: "ok", message: "You are on the list. We will email you when it publishes." });
}

// ---------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------
function adminOk(req: Request): boolean {
  const k = (req.headers.get("x-admin-key") ?? "").trim();
  return !!ADMIN_KEY && ADMIN_KEY.length >= 20 && k === ADMIN_KEY;
}

async function handleAdminComments(req: Request, url: URL): Promise<Response> {
  if (!adminOk(req)) return json({ error: "unauthorized" }, 401);
  const st = clean(url.searchParams.get("status"), 20) || "pending";
  const list = await rows(`/rest/v1/research_comments?select=*&status=eq.${st}&order=created_at.desc&limit=500`);
  return json({ status: "ok", rows: list });
}

async function handleAdminModerate(b: any, req: Request): Promise<Response> {
  if (!adminOk(req)) return json({ error: "unauthorized" }, 401);
  const ids: string[] = Array.isArray(b?.ids) ? b.ids.filter((x: unknown) => /^[0-9a-f-]{36}$/.test(String(x))) : [];
  const decision = clean(b?.decision, 20);
  if (!ids.length) return json({ error: "no_ids" }, 400);
  if (!["approved", "rejected", "hidden", "pending"].includes(decision)) return json({ error: "bad_decision" }, 400);

  const patch = {
    status: decision,
    decision_notes: clean(b?.notes, 400),
    decided_by: clean(b?.by, 80) || "admin",
    decided_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const r = await supa("PATCH", `/rest/v1/research_comments?id=in.(${ids.join(",")})`, patch, { Prefer: "return=minimal" });
  if (!r.ok) return json({ error: "save_failed" }, 502);
  return json({ status: "ok", updated: ids.length, decision });
}

/* Everyone who has identified themselves on the hub, for the admin portal. The portal is a
   static page and cannot hold the service key, and these tables have their grants revoked from
   anon, so this is the only way it can read them. Counts are folded in here rather than left to
   the browser so the portal does not have to pull every comment and vote to show a row. */
async function handleAdminPeople(req: Request): Promise<Response> {
  if (!adminOk(req)) return json({ error: "unauthorized" }, 401);

  const people = await rows(`/rest/v1/research_participants?select=id,display_name,email,linkedin_url,email_verified,blocked,block_reason,created_at&order=created_at.desc&limit=5000`);
  const cs = await rows(`/rest/v1/research_comments?select=participant_id,status&participant_id=not.is.null&limit=20000`);
  const vs = await rows(`/rest/v1/research_poll_votes?select=participant_id&participant_id=not.is.null&limit=20000`);

  const approved: Record<string, number> = {}, pending: Record<string, number> = {}, voted: Record<string, number> = {};
  for (const c of cs) {
    if (c.status === "approved") approved[c.participant_id] = (approved[c.participant_id] ?? 0) + 1;
    else if (c.status === "pending") pending[c.participant_id] = (pending[c.participant_id] ?? 0) + 1;
  }
  for (const v of vs) voted[v.participant_id] = (voted[v.participant_id] ?? 0) + 1;

  return json({
    status: "ok",
    rows: people.map((p: any) => ({
      id: p.id,
      display_name: p.display_name,
      email: p.email,
      linkedin_url: p.linkedin_url,
      blocked: p.blocked,
      block_reason: p.block_reason,
      created_at: p.created_at,
      comments_approved: approved[p.id] ?? 0,
      comments_pending: pending[p.id] ?? 0,
      questions_answered: voted[p.id] ?? 0,
    })),
  });
}

/* The notify lists, one row per person per thing they asked to hear about. */
async function handleAdminNotify(req: Request): Promise<Response> {
  if (!adminOk(req)) return json({ error: "unauthorized" }, 401);
  const list = await rows(`/rest/v1/research_notify?select=id,study_key,email,display_name,source,notified_at,created_at&order=created_at.desc&limit=5000`);
  return json({ status: "ok", rows: list });
}

/* Block or unblock a profile. Blocking stops them voting and commenting but keeps what they
   already wrote, so a thread does not develop holes. */
async function handleAdminBlock(b: any, req: Request): Promise<Response> {
  if (!adminOk(req)) return json({ error: "unauthorized" }, 401);
  const id = clean(b?.id, 40);
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: "bad_id" }, 400);
  const blocked = b?.blocked === true;
  const r = await supa("PATCH", `/rest/v1/research_participants?id=eq.${id}`,
    { blocked, block_reason: blocked ? clean(b?.reason, 400) : null, updated_at: new Date().toISOString() },
    { Prefer: "return=minimal" });
  if (!r.ok) return json({ error: "save_failed" }, 502);
  return json({ status: "ok", id, blocked });
}

async function handleAdminStats(req: Request): Promise<Response> {
  if (!adminOk(req)) return json({ error: "unauthorized" }, 401);
  const count = async (path: string) => {
    const r = await supa("GET", path, undefined, { Prefer: "count=exact", Range: "0-0" });
    return parseInt((r.headers.get("content-range") ?? "*/0").split("/")[1] || "0", 10);
  };
  return json({
    status: "ok",
    votes: await count("/rest/v1/research_poll_votes?select=id"),
    participants: await count("/rest/v1/research_participants?select=id"),
    comments_pending: await count("/rest/v1/research_comments?select=id&status=eq.pending"),
    comments_approved: await count("/rest/v1/research_comments?select=id&status=eq.approved"),
    notify: await count("/rest/v1/research_notify?select=id"),
    threads_pending: await count("/rest/v1/research_threads?select=id&status=eq.pending"),
    threads_approved: await count("/rest/v1/research_threads?select=id&status=eq.approved"),
  });
}

// ---------------------------------------------------------------------
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  let b: any = {};
  if (req.method === "POST") { try { b = await req.json(); } catch (_) { /* empty */ } }
  const action = String(b?.action ?? url.searchParams.get("action") ?? "");

  try {
    if (action === "bootstrap") return await handleBootstrap(b);
    if (action === "vote") return await handleVote(b, req);
    if (action === "results") return await handleResults(b);
    if (action === "signup") return await handleSignup(b, req);
    if (action === "comments") return await handleComments(b, url);
    if (action === "comment") return await handleComment(b, req);
    if (action === "notify") return await handleNotify(b, req);
    if (action === "proposeThread") return await handleProposeThread(b, req);
    if (action === "threads") return await handleThreads();
    if (action === "adminComments") return await handleAdminComments(req, url);
    if (action === "adminModerate") return await handleAdminModerate(b, req);
    if (action === "adminThreads") return await handleAdminThreads(req, url);
    if (action === "adminThreadModerate") return await handleAdminThreadModerate(b, req);
    if (action === "adminStats") return await handleAdminStats(req);
    if (action === "adminPeople") return await handleAdminPeople(req);
    if (action === "adminNotify") return await handleAdminNotify(req);
    if (action === "adminBlock") return await handleAdminBlock(b, req);
    if (action === "version") return json({ build: "research-engage-v1.4", poll: POLL_KEY, studies: [...STUDIES] });
    return json({ error: "unknown_action" }, 400);
  } catch (err) {
    return json({ error: "server_error", message: "Something went wrong. Please try again." }, 500);
  }
});
