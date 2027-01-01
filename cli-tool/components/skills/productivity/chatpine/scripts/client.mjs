// Shared Node client, copied into each skill at packaging time. No runtime npm install.
import { randomBytes, createHash } from "node:crypto";
import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
const random = () => randomBytes(32).toString("base64url");
class UserError extends Error {}
const fail = (s) => {
  throw new UserError(s);
};
export const safeMessage = (e) =>
  e instanceof UserError
    ? e.message
    : "Could not finish the operation. Check the connection and try again.";

// Secrets are passed through stdin only. Never put a token in argv or diagnostics.
export function systemStore(resource, app = "Pine") {
  const service =
    "com.qiayan.agent." + createHash("sha256").update(resource).digest("hex");
  const account = "oauth";
  const mac = process.platform === "darwin";
  if (!mac && process.platform !== "linux")
    fail(
      "Use macOS Keychain or Linux Secret Service on a desktop with a browser.",
    );
  const run = (args, input) =>
    spawnSync(mac ? "/usr/bin/security" : "secret-tool", args, {
      input: input || "",
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 32768,
    });
  const attrs = ["service", service, "account", account];
  const lookup = () => {
    const r = run(
      mac
        ? ["find-generic-password", "-s", service, "-a", account, "-w"]
        : ["lookup", ...attrs],
    );
    if (r.status === (mac ? 44 : 1) && !r.error && (!r.stderr || mac))
      return null;
    if (r.status !== 0 || r.error)
      fail(
        "Cannot access the system credential store. Unlock Keychain or check Linux secret-tool.",
      );
    return r.stdout.trim();
  };
  return {
    read() {
      const item = lookup();
      if (!item) return null;
      const v = JSON.parse(Buffer.from(item, "base64url").toString());
      if (
        typeof v.access !== "string" ||
        typeof v.client_id !== "string" ||
        !Number.isFinite(v.expires)
      )
        fail("Invalid saved session. Run logout.");
      return v;
    },
    write(v) {
      const item = Buffer.from(JSON.stringify(v)).toString("base64url");
      const r = mac
        ? run(
            ["-i"],
            "add-generic-password -U -s " +
              service +
              " -a " +
              account +
              " -l " +
              app.replaceAll(" ", "") +
              "-OAuth -w " +
              item +
              "\n",
          )
        : run(["store", "--label=" + app + " OAuth", ...attrs], item);
      if (r.status !== 0 || lookup() !== item)
        fail(
          "Could not save the session in the system credential store. Review Connected apps.",
        );
    },
    clear() {
      if (!lookup()) return;
      const r = run(
        mac
          ? ["delete-generic-password", "-s", service, "-a", account]
          : ["clear", ...attrs],
      );
      if (r.status !== 0) fail("Unable to clear the local credential.");
    },
  };
}
function browse(url) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      process.platform === "darwin" ? "open" : "xdg-open",
      [url],
      { stdio: "ignore" },
    );
    proc.on("error", reject);
    proc.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new UserError("Cannot open the desktop browser.")),
    );
  });
}
function callback(issuer, state, app) {
  let accept, reject;
  const result = new Promise((a, b) => {
    accept = a;
    reject = b;
  });
  const server = createServer((req, res) => {
    const host = "127.0.0.1:" + server.address().port;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    );
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Type", "text/html;charset=utf-8");
    if (
      req.method !== "GET" ||
      req.headers.host !== host ||
      !req.url.startsWith("/callback?")
    ) {
      res.writeHead(404);
      return res.end();
    }
    const q = new URL(req.url, "http://" + host).searchParams;
    if (q.get("state") !== state || q.get("iss") !== issuer) {
      res.writeHead(400);
      return res.end("Invalid authorization response.");
    }
    const language=q.get('pine_lang')||req.headers['accept-language']?.split(',')[0]||'en'
    const copy={
      en:['Access declined','Authorization received','Request cancelled.','Return to your assistant. You can close this window.'],
      zh:['已拒绝连接','授权成功','已取消请求。','请返回助手继续操作，可以关闭此窗口。'],
      es:['Acceso rechazado','Acceso autorizado','Solicitud cancelada.','Vuelve al asistente. Puedes cerrar esta ventana.'],
      pt:['Acesso negado','Acesso autorizado','Pedido cancelado.','Volte ao assistente. Pode fechar esta janela.'],
      ja:['許可されませんでした','認証が完了しました','リクエストをキャンセルしました。','この画面を閉じてアシスタントに戻ってください。'],
      de:['Zugriff abgelehnt','Zugriff gewährt','Anfrage abgebrochen.','Kehre zum Assistenten zurück. Du kannst dieses Fenster schließen.'],
      fr:['Accès refusé','Accès autorisé','Demande annulée.','Revenez à votre assistant. Vous pouvez fermer cette fenêtre.']
    }
    const key=language.split('-')[0].toLowerCase()
    const lang=Object.hasOwn(copy,key)?key:'en'
    const labels=copy[lang]
    const code = q.get("code"),
      denied = q.has("error") || !code;
    res.end(
      `<!doctype html><html lang="${lang}"><meta name=viewport content="width=device-width"><title>${app}</title><style>body{background:#f4f6fd;color:#192343;font:16px/1.7 system-ui;margin:14vh auto;padding:22px;max-width:440px}main{padding:32px;background:white;border:1px solid #dde2f0;border-radius:18px}b{color:#153cf0}h1{font-size:23px}</style><main><b>${app} · Skill</b><h1>${labels[denied?0:1]}</h1>${labels[denied?2:3]}</main></html>`,
    );
    if (denied) reject(new UserError("Authorization declined."));
    else accept(code);
  });
  return { server, result };
}
export function createClient({
  issuer,
  path,
  app,
  scopes,
  profiles = {},
  required = {},
  list,
  store,
  open = browse,
}) {
  const resource = issuer + path;
  if (
    !/^[a-zA-Z0-9 -]+$/.test(app) ||
    new URL(resource).origin !== issuer ||
    !issuer.startsWith("https://")
  )
    fail("客户端配置错误。");
  store ??= systemStore(resource, app);
  const request = (url, options) =>
    fetch(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
  const exchange = (body) =>
    request(issuer + "/oauth/token", {
      method: "POST",
      body: new URLSearchParams(body),
    });
  async function save(r, client_id, persist = true) {
    if (!r.ok) fail("Authorization could not be completed. Connect again.");
    const data = await r.json();
    if (!data.access_token || !Number.isFinite(data.expires_in))
      fail("授权响应无效。");
    const session = {
      client_id,
      access: data.access_token,
      refresh: data.refresh_token,
      expires: Date.now() + data.expires_in * 1000,
    };
    try {
      if (persist) store.write(session);
    } catch (err) {
      await revoke(session).catch(() => {});
      throw err;
    }
    return session;
  }
  async function login(requested, added = []) {
    const state = random(),
      verifier = random(),
      { server, result } = callback(issuer, state, app);
    result.catch(() => {});
    let timer;
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const redirect_uri =
        "http://127.0.0.1:" + server.address().port + "/callback";
      const r = await request(issuer + "/oauth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: app + " Skill",
          redirect_uris: [redirect_uri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        }),
      });
      if (!r.ok) fail("客户端注册未完成。");
      const { client_id } = await r.json();
      const q = new URLSearchParams({
        client_id,
        redirect_uri,
        resource,
        state,
        scope: requested.join(" "),
        ...(/^(en|zh|fr|es|ja|de|pt-BR)$/.test(process.env.PINE_UI_LOCALE||"")?{ui_locales:process.env.PINE_UI_LOCALE}:{}),
        ...(added.length ? { pine_added: added.join(" ") } : {}),
        response_type: "code",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
      });
      console.error(
        "Review access in your browser. The original task will continue automatically.",
      );
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(new UserError("Authorization timed out. No action taken.")),
          180000,
        );
      });
      const code = await Promise.race([
        Promise.resolve(open(issuer + "/authorize?" + q)).then(() => result),
        timeout,
      ]);
      return save(
        await exchange({
          grant_type: "authorization_code",
          client_id,
          redirect_uri,
          resource,
          code,
          code_verifier: verifier,
        }),
        client_id,
        false,
      );
    } finally {
      clearTimeout(timer);
      server.close();
      server.closeIdleConnections();
    }
  }
  async function refresh(session) {
    if (!session.refresh) fail("授权已到期。请使用 login 重新连接。");
    const r = await exchange({
      grant_type: "refresh_token",
      refresh_token: session.refresh,
      client_id: session.client_id,
      resource,
    });
    if (r.status === 400 || r.status === 401) {
      store.clear();
      fail("Access expired or revoked. Run login to reconnect.");
    }
    return save(r, session.client_id);
  }
  async function revoke(session) {
    const r = await exchange({
      client_id: session.client_id,
      token: session.refresh || session.access,
      token_type_hint: session.refresh ? "refresh_token" : "access_token",
    });
    if (!r.ok) fail("服务端撤销未确认，请在已连接的应用中检查。");
  }
  return async function call(action, data = {}, workflow) {
    if (!/^[a-z_]+$/.test(action)) fail("操作名无效。");
    if (process.env.PINE_NO_ACCOUNT === "1")
      fail("Account access disabled by PINE_NO_ACCOUNT. Local validation is available.");
    let session = store.read();
    if (action === "logout") {
      if (session) await revoke(session);
      store.clear();
      return { connected: false };
    }
    if (action === "status" && !session) return { connected: false };
    const op = ["login", "status"].includes(action) ? "capabilities" : action;
    const profile = action === "login" ? data.profile : workflow;
    const requested = profile
      ? Object.hasOwn(profiles, profile)
        ? profiles[profile]
        : null
      : ((action === "login" ? data.scopes : null) ??
        (action === "login"
          ? profiles.full || scopes
          : required[op] || (op==="capabilities" ? required[list] : null) || scopes));
    if (
      !Array.isArray(requested) ||
      !requested.length ||
      requested.some((s) => !scopes.includes(s)) ||
      new Set(requested).size !== requested.length
    )
      fail("Unknown profile or invalid scopes.");
    const needed = required[op] || [];
    if (profile && needed.some((s) => !requested.includes(s)))
      fail("Profile does not cover this action.");
    async function send(auth, name, payload = {}) {
      return request(resource + "/" + name, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + auth.access,
          "X-Pine-Workflow": app.toLowerCase(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
    }
    async function inspect(auth, allowRefresh = false) {
      let r = await send(auth, "capabilities");
      // Refresh only during a read-only check. Never replay a business write.
      if (allowRefresh && r.status === 401) {
        session = await refresh(auth);
        r = await send(session, "capabilities");
      }
      if (!r.ok)
        fail(
          "Cannot check account access (HTTP " +
            r.status +
            "). Review the account before retrying.",
        );
      const c = await r.json();
      if (!Array.isArray(c.scope) || !Array.isArray(c.actions))
        fail("Invalid capabilities.");
      return c;
    }
    let access;
    if (session && action !== "login") {
      const expiring = session.expires < Date.now() + 60000;
      if (expiring) session = await refresh(session);
      access = await inspect(session, !expiring);
    }
    const missing = requested.filter((s) => !access?.scope.includes(s));
    if (
      !session ||
      action === "login" ||
      (op !== "capabilities" && missing.length)
    ) {
      const old = session;
      const union = [
        ...new Set([
          ...(access?.scope || []).filter((s) => scopes.includes(s)),
          ...requested,
        ]),
      ];
      const next = await login(union, access ? missing : []);
      let granted;
      try {
        granted = await inspect(next);
        if (access && (!access.account || granted.account !== access.account))
          fail(
            "Account changed. Original connection retained. No operation sent.",
          );
        if (op !== "capabilities" && !granted.actions.includes(op))
          fail("Required permission was not granted. No action taken.");
        store.write(next);
      } catch (e) {
        await revoke(next).catch(() => {});
        throw e;
      }
      session = next;
      access = granted;
      if (old) await revoke(old);
    }
    if (op === "capabilities")
      return { connected: true, actions: access.actions, scope: access.scope };
    if (!access.actions.includes(op))
      fail("Action unavailable. Check product version and permissions.");
    const r = await send(session, op, data);
    if(r.status===429)fail("Rate limited. Wait before retrying. Check the result before repeating a write.")
    if(r.status===402){
      const body=await r.json().catch(()=>({}))
      fail((body.error||"Account limit reached.")+" Check your plan at "+issuer+(app==="ChatPine"?"/pricing":"/pricing/"))
    }
    if (r.status === 403)
      fail(
        "Access denied. Check resource ownership, plan and operation restrictions.",
      );
    if (!r.ok) {
      const out = await r.json().catch(() => ({}));
      fail(out.error || "Request failed HTTP " + r.status);
    }
    return r.json();
  };
}
