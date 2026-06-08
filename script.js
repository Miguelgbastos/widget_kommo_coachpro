define(["jquery", "underscore", "twigjs"], function ($, _, Twig) {
  var EVT_NS = ".coachprowidget";
  var SESSION_KEY = "coachpro_kommo_auth_v4";
  var INJECT_MARKER_ID = "wt-coachpro-auth-injected";
  var BRIDGE_MSG_TYPE = "COACHPRO_KOMMO_WIDGET_AUTH";
  var KOMMO_OAUTH_MSG_TYPE = "COACHPRO_KOMMO_OAUTH_DONE";
  var ANALYSIS_CACHE_KEY_PREFIX = "coachpro_kommo_lead_analysis_v1";

  var COACHPRO_APP_ORIGIN = "https://app.coachpro.ia.br";
  var COACHPRO_PUBLIC_CONTACT_URL = "https://coachpro.ia.br/contato";
  var COACHPRO_PUBLIC_LEGAL_URL = "https://coachpro.ia.br/legal";
  var ANALYZE_URL = COACHPRO_APP_ORIGIN + "/api/kommo/widget/analyze";
  var SESSION_REFRESH_URL =
    COACHPRO_APP_ORIGIN + "/api/kommo/widget/session/refresh";
  var BRIDGE_PATH = "/kommo-widget-bridge";
  var KOMMO_OAUTH_START_PATH = "/api/integrations/kommo/oauth/start";
  var KOMMO_OAUTH_STATUS_PATH = "/api/integrations/kommo/oauth/status";
  var TEAM_BOOTSTRAP_URL = COACHPRO_APP_ORIGIN + "/api/kommo/widget/team/bootstrap";
  var TEAM_KOMMO_USERS_URL = COACHPRO_APP_ORIGIN + "/api/kommo/widget/team/kommo-users";
  var TEAM_MAPPINGS_URL = COACHPRO_APP_ORIGIN + "/api/kommo/widget/team/user-mappings";
  var TEAM_MEMBERS_URL = COACHPRO_APP_ORIGIN + "/api/kommo/widget/team/members";
  var ACCOUNT_MEMBERS_URL = COACHPRO_APP_ORIGIN + "/api/account-members";
  var SETTINGS_TAB_KEY = "coachpro_widget_settings_tab_v1";

  var kommoOauthState = {
    connected: false,
    status: "missing",
    subdomain: "",
    error: "",
  };

  var teamState = {
    loaded: false,
    loading: false,
    account: null,
    members: [],
    kommoUsers: [],
    mappings: [],
    canManageMappings: false,
    canCreateMembers: false,
    error: "",
  };

  var syncTeamPermissionsFromAccount = function () {
    var acc = teamState.account;
    if (!acc) {
      teamState.canManageMappings = false;
      teamState.canCreateMembers = false;
      return;
    }
    var canTeam =
      acc.can_manage_team === true ||
      acc.can_manage_mappings === true ||
      acc.can_create_members === true ||
      acc.is_owner === true ||
      acc.is_billing_owner === true;
    teamState.canManageMappings = canTeam;
    teamState.canCreateMembers = canTeam;
  };

  var escapeHtml = function (value) {
    if (value == null) return "";
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  };

  var trimStr = function (v) {
    return v == null ? "" : String(v).trim();
  };

  var normalizeEpochSeconds = function (value) {
    if (value == null || value === "") return 0;
    var numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric > 1e12 ? Math.floor(numeric / 1000) : Math.floor(numeric);
    }
    var parsedMs = Date.parse(String(value));
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return Math.floor(parsedMs / 1000);
    }
    return 0;
  };

  var detectKommoSubdomain = function () {
    try {
      var host = trimStr(window.location.hostname).toLowerCase();
      if (host.endsWith(".kommo.com")) return host.replace(/\.kommo\.com$/, "");
      return host;
    } catch (e) {
      return "";
    }
  };

  var readAuthSession = function () {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.access_token) return null;
      parsed.expires_at = normalizeEpochSeconds(parsed.expires_at);
      return parsed;
    } catch (e) {
      return null;
    }
  };

  var saveAuthSession = function (payload) {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        access_token: payload.access_token,
        refresh_token: payload.refresh_token || "",
        expires_at: normalizeEpochSeconds(payload.expires_at),
        user_id: trimStr(payload.user_id),
        user_email: trimStr(payload.user_email),
        captured_at: new Date().toISOString(),
      }),
    );
  };

  var refreshCoachProSession = function (done) {
    var auth = readAuthSession();
    if (!auth || !auth.refresh_token) {
      if (done) done(null, null);
      return;
    }
    $.ajax({
      url: SESSION_REFRESH_URL,
      method: "POST",
      timeout: 20000,
      dataType: "json",
      contentType: "application/json",
      data: JSON.stringify({
        refresh_token: auth.refresh_token,
      }),
      success: function (res) {
        var next = res && res.session ? res.session : null;
        if (next && next.access_token) {
          saveAuthSession({
            access_token: next.access_token,
            refresh_token: next.refresh_token || auth.refresh_token,
            expires_at: next.expires_at,
            user_id: next.user_id || auth.user_id,
            user_email: next.user_email || auth.user_email,
          });
          if (done) done(null, readAuthSession());
          return;
        }
        if (done) done("Sessão renovada inválida.", null);
      },
      error: function (xhr) {
        var msg =
          (xhr && xhr.responseJSON && xhr.responseJSON.error) ||
          "Falha ao renovar sessão da Coach Pro.";
        if (done) done(msg, null);
      },
    });
  };

  var openCoachProAuthPopup = function () {
    var origin = trimStr((window.location && window.location.origin) || "");
    var url =
      COACHPRO_APP_ORIGIN +
      BRIDGE_PATH +
      "?origin=" +
      encodeURIComponent(origin || "*");
    var w = 520;
    var h = 640;
    var left = window.screenX + (window.outerWidth - w) / 2;
    var top = window.screenY + (window.outerHeight - h) / 2;
    window.open(
      url,
      "coachpro_kommo_oauth",
      "scrollbars=yes,resizable=yes,width=" +
        w +
        ",height=" +
        h +
        ",left=" +
        left +
        ",top=" +
        top,
    );
  };

  var openKommoOAuthPopup = function () {
    var auth = readAuthSession();
    var subdomain = detectKommoSubdomain();
    if (!auth || !auth.user_id) {
      kommoOauthState.error =
        "Faça login na Coach Pro antes de conectar o OAuth da Kommo.";
      scheduleMountSettings();
      return;
    }
    if (!subdomain) {
      kommoOauthState.error = "Subdomínio Kommo não detectado.";
      scheduleMountSettings();
      return;
    }
    kommoOauthState.error = "";
    var url =
      COACHPRO_APP_ORIGIN +
      KOMMO_OAUTH_START_PATH +
      "?coachpro_user_id=" +
      encodeURIComponent(auth.user_id) +
      "&subdomain=" +
      encodeURIComponent(subdomain);
    window.open(
      url,
      "coachpro_kommo_marketplace_oauth",
      "scrollbars=yes,resizable=yes,width=860,height=700",
    );
  };

  var fetchKommoOAuthStatus = function (done) {
    var subdomain = detectKommoSubdomain();
    $.ajax({
      url: COACHPRO_APP_ORIGIN + KOMMO_OAUTH_STATUS_PATH,
      method: "GET",
      dataType: "json",
      data: {
        subdomain: subdomain,
      },
      success: function (res) {
        kommoOauthState.connected = !!(res && res.connected);
        kommoOauthState.status = trimStr(res && res.status) || "missing";
        kommoOauthState.subdomain = trimStr(res && res.subdomain) || subdomain;
        kommoOauthState.error = "";
        if (done) done();
      },
      error: function () {
        kommoOauthState.connected = false;
        kommoOauthState.status = "missing";
        kommoOauthState.subdomain = subdomain;
        kommoOauthState.error = "Falha ao consultar status OAuth Kommo.";
        if (done) done();
      },
    });
  };

  var refreshKommoOAuthStatusWithRetry = function (attempt, maxAttempts) {
    var nextAttempt = Number(attempt || 1);
    var cap = Number(maxAttempts || 8);
    fetchKommoOAuthStatus(function () {
      scheduleMountSettings();
      if (kommoOauthState.connected) return;
      if (nextAttempt >= cap) return;
      if (kommoOauthState.status === "linked_to_other_user") return;
      window.setTimeout(function () {
        refreshKommoOAuthStatusWithRetry(nextAttempt + 1, cap);
      }, 900);
    });
  };

  var getCurrentKommoUser = function () {
    try {
      if (typeof APP !== "undefined" && APP.constant) {
        var user = APP.constant("user");
        if (user && user.id) {
          return {
            id: Number(user.id),
            name: trimStr(user.name || user.login || ""),
          };
        }
      }
    } catch (e) {}
    return { id: 0, name: "" };
  };

  var buildAuthHeaders = function (session) {
    var headers = {};
    if (session && session.access_token) {
      headers.Authorization = "Bearer " + session.access_token;
      headers["X-CoachPro-Refresh-Token"] = session.refresh_token || "";
    }
    return headers;
  };

  var findMappingForKommoUser = function (kommoUserId) {
    if (!kommoUserId || !teamState.mappings || !teamState.mappings.length) return null;
    for (var i = 0; i < teamState.mappings.length; i++) {
      if (Number(teamState.mappings[i].kommo_user_id) === Number(kommoUserId)) {
        return teamState.mappings[i];
      }
    }
    return null;
  };

  /**
   * Lista completa para o dropdown: administrador + todos os registos em account_members
   * (via /api/account-members), sem filtrar só por can_run_analysis.
   */
  var normalizeMembersForDropdown = function (rows, account) {
    var options = [];
    var seen = {};

    var pushOption = function (opt) {
      var uid = trimStr(opt.user_id);
      if (!uid || seen[uid]) return;
      seen[uid] = true;
      options.push(opt);
    };

    var apiRows = Array.isArray(rows) ? rows : [];
    for (var i = 0; i < apiRows.length; i++) {
      var r = apiRows[i] || {};
      var uid = trimStr(r.memberUserId || r.member_user_id);
      if (!uid) continue;
      var email = trimStr(r.memberEmail || r.member_email);
      var role = trimStr(r.role) === "owner" ? "owner" : "member";
      var status = trimStr(r.status) || "active";
      var label = email || uid.substring(0, 8) + "…";
      if (role === "owner") {
        label += " (Administrador)";
      } else {
        label += " (Membro)";
      }
      if (status === "disabled") {
        label += " [inativo]";
      }
      pushOption({
        user_id: uid,
        email: email,
        role: role,
        status: status,
        label: label,
      });
    }

    if (account && account.workspace_user_id) {
      var ownerEmail = trimStr(account.email || "");
      pushOption({
        user_id: trimStr(account.workspace_user_id),
        email: ownerEmail,
        role: "owner",
        status: "active",
        label: ownerEmail
          ? ownerEmail + " (Administrador)"
          : "Administrador da conta",
      });
    }

    options.sort(function (a, b) {
      if (a.role === "owner" && b.role !== "owner") return -1;
      if (b.role === "owner" && a.role !== "owner") return 1;
      return String(a.label || "").localeCompare(String(b.label || ""), "pt-BR");
    });

    return options;
  };

  var normalizeKommoLabelKey = function (value) {
    return String(value || "")
      .normalize("NFKC")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  };

  var normalizeKommoUsersForDropdown = function (rows) {
    var byId = {};
    var apiRows = Array.isArray(rows) ? rows : [];

    for (var i = 0; i < apiRows.length; i++) {
      var r = apiRows[i] || {};
      var id = Number(r.id);
      if (!Number.isFinite(id) || id <= 0) continue;
      if (r.is_active !== true) continue;
      if (byId[id]) continue;
      byId[id] = {
        id: id,
        name: trimStr(r.name) || "Usuário " + id,
        email: trimStr(r.email) || null,
        is_active: true,
      };
    }

    var ids = Object.keys(byId)
      .map(function (k) {
        return Number(k);
      })
      .sort(function (a, b) {
        return a - b;
      });

    var options = [];
    var seenEmails = {};
    var seenNames = {};

    for (var j = 0; j < ids.length; j++) {
      var u = byId[ids[j]];
      var emailKey = u.email ? u.email.toLowerCase() : "";
      if (emailKey && seenEmails[emailKey]) continue;

      var nameKey = normalizeKommoLabelKey(u.name);
      if (!nameKey) nameKey = "usuario " + u.id;
      if (seenNames[nameKey]) continue;

      if (emailKey) seenEmails[emailKey] = true;
      seenNames[nameKey] = true;
      options.push(u);
    }

    options.sort(function (a, b) {
      return String(a.name || "").localeCompare(String(b.name || ""), "pt-BR");
    });

    return options;
  };

  var loadAccountMembersFull = function (done) {
    var auth = readAuthSession();
    if (!auth || !auth.access_token) {
      if (done) done();
      return;
    }
    $.ajax({
      url: ACCOUNT_MEMBERS_URL,
      method: "GET",
      timeout: 20000,
      headers: buildAuthHeaders(auth),
      dataType: "json",
      success: function (res) {
        var rows = res && res.members ? res.members : [];
        if (rows.length > 0) {
          teamState.members = normalizeMembersForDropdown(rows, teamState.account);
        }
        if (done) done();
      },
      error: function () {
        if (done) done();
      },
    });
  };

  var loadTeamBootstrap = function (done) {
    var auth = readAuthSession();
    if (!auth || !auth.access_token) {
      teamState.loaded = true;
      if (done) done();
      return;
    }
    teamState.loading = true;
    $.ajax({
      url: TEAM_BOOTSTRAP_URL,
      method: "GET",
      timeout: 20000,
      headers: buildAuthHeaders(auth),
      dataType: "json",
      data: { kommo_subdomain: detectKommoSubdomain() },
      success: function (res) {
        teamState.account = res && res.account ? res.account : null;
        teamState.members = normalizeMembersForDropdown(
          res && res.members ? res.members : [],
          teamState.account,
        );
        teamState.mappings = res && res.mappings ? res.mappings : [];
        syncTeamPermissionsFromAccount();
        teamState.error = "";
        if (res && res.refreshed_session && res.refreshed_session.access_token) {
          saveAuthSession(res.refreshed_session);
        }
      },
      error: function (xhr) {
        teamState.error =
          (xhr && xhr.responseJSON && xhr.responseJSON.error) ||
          "Falha ao carregar equipe Coach Pro.";
      },
      complete: function () {
        teamState.loading = false;
        teamState.loaded = true;
        if (done) done();
      },
    });
  };

  var loadKommoUsersForMapping = function (done) {
    var auth = readAuthSession();
    if (!auth || !auth.access_token) {
      if (done) done("Faça login na Coach Pro.");
      return;
    }
    $.ajax({
      url: TEAM_KOMMO_USERS_URL,
      method: "GET",
      timeout: 20000,
      headers: buildAuthHeaders(auth),
      dataType: "json",
      data: { kommo_subdomain: detectKommoSubdomain() },
      success: function (res) {
        teamState.kommoUsers = normalizeKommoUsersForDropdown(
          res && res.users ? res.users : [],
        );
        if (done) done(null);
      },
      error: function (xhr) {
        var msg =
          (xhr && xhr.responseJSON && xhr.responseJSON.error) ||
          "Falha ao listar usuários Kommo.";
        if (done) done(msg);
      },
    });
  };

  var saveUserMappings = function (mappings, done) {
    var auth = readAuthSession();
    if (!auth || !auth.access_token) {
      if (done) done("Faça login na Coach Pro.");
      return;
    }
    $.ajax({
      url: TEAM_MAPPINGS_URL,
      method: "PUT",
      timeout: 20000,
      headers: buildAuthHeaders(auth),
      contentType: "application/json",
      dataType: "json",
      data: JSON.stringify({
        kommo_subdomain: detectKommoSubdomain(),
        mappings: mappings,
      }),
      success: function (res) {
        teamState.mappings = res && res.mappings ? res.mappings : mappings;
        if (done) done(null);
      },
      error: function (xhr) {
        var msg =
          (xhr && xhr.responseJSON && xhr.responseJSON.error) ||
          "Falha ao salvar associações.";
        if (done) done(msg);
      },
    });
  };

  var formatCoachProSummary = function (auth) {
    if (!auth) {
      return (
        '<div style="padding:10px;border:1px dashed #ccc;border-radius:6px;background:#fafafa;font-size:11px;color:#555;">' +
        "<b>Coach Pro:</b> não autenticado. Membros da equipe devem entrar com o próprio login ou ser associados abaixo." +
        "</div>"
      );
    }
    var acc = teamState.account;
    var roleLabel = acc && acc.is_owner ? "Administrador" : acc && acc.is_member ? "Membro da equipe" : "Usuário";
    var canAnalyze =
      acc && acc.can_run_analysis === false
        ? '<span style="color:#c53030;">Sem permissão para analisar</span>'
        : '<span style="color:#276749;">Pode analisar</span>';
    var kommoUser = getCurrentKommoUser();
    var mapped = kommoUser.id ? findMappingForKommoUser(kommoUser.id) : null;
    var mapLine = "";
    if (kommoUser.id) {
      mapLine =
        "<div><b>Usuário Kommo atual:</b> " +
        escapeHtml(kommoUser.name || "ID " + kommoUser.id) +
        (mapped
          ? ' → <span style="color:#276749;">' +
            escapeHtml(mapped.coachpro_email || mapped.coachpro_user_id) +
            "</span>"
          : ' → <span style="color:#c05621;">não associado</span>') +
        "</div>";
    }
    return (
      '<div style="padding:10px;border:1px solid #c6f6d5;border-radius:6px;background:#f0fff4;font-size:11px;color:#22543d;line-height:1.45;">' +
      "<div><b>E-mail:</b> " +
      escapeHtml(auth.user_email || acc && acc.email || "—") +
      "</div>" +
      "<div><b>Papel:</b> " +
      escapeHtml(roleLabel) +
      " · " +
      canAnalyze +
      "</div>" +
      (acc && acc.workspace_user_id
        ? "<div><b>Conta (workspace):</b> " +
          escapeHtml(String(acc.workspace_user_id).slice(0, 8)) +
          "…</div>"
        : "") +
      mapLine +
      "</div>"
    );
  };

  var buildComplianceFooterHtml = function () {
    return (
      '<div role="contentinfo" aria-label="Coach Pro — suporte e documentos legais" style="margin-top:12px;padding-top:10px;border-top:1px solid #e2e8f0;font-size:10px;color:#718096;line-height:1.5;text-align:center;">' +
      '<a href="' +
      COACHPRO_PUBLIC_CONTACT_URL +
      '" target="_blank" rel="noopener noreferrer" style="color:#3182ce;text-decoration:underline;">Suporte</a>' +
      '<span aria-hidden="true"> · </span>' +
      '<a href="' +
      COACHPRO_PUBLIC_LEGAL_URL +
      '" target="_blank" rel="noopener noreferrer" style="color:#3182ce;text-decoration:underline;">Termos, privacidade e cookies</a>' +
      "</div>"
    );
  };

  var formatKommoOAuthSummary = function () {
    if (kommoOauthState.connected) {
      return '<div style="margin-top:8px;padding:8px;border:1px solid #9ae6b4;background:#f0fff4;border-radius:6px;font-size:11px;color:#276749;"><b>Kommo OAuth:</b> conectado (' +
        escapeHtml(kommoOauthState.subdomain || "conta atual") +
        ")</div>";
    }
    if (kommoOauthState.status === "linked_to_other_user") {
      return '<div style="margin-top:8px;padding:8px;border:1px solid #f6ad55;background:#fffaf0;border-radius:6px;font-size:11px;color:#9c4221;"><b>Kommo OAuth:</b> conectado em outro usuário Coach Pro. Faça login na conta correta e reconecte.</div>';
    }
    if (kommoOauthState.status === "missing_owner") {
      return '<div style="margin-top:8px;padding:8px;border:1px solid #f6ad55;background:#fffaf0;border-radius:6px;font-size:11px;color:#9c4221;"><b>Kommo OAuth:</b> sem vínculo Coach Pro. Faça login na Coach Pro e reconecte o OAuth.</div>';
    }
    if (kommoOauthState.status === "expired") {
      return '<div style="margin-top:8px;padding:8px;border:1px solid #f6ad55;background:#fffaf0;border-radius:6px;font-size:11px;color:#9c4221;"><b>Kommo OAuth:</b> expirado. Clique em "Autenticar com a Kommo OAuth".</div>';
    }
    if (kommoOauthState.status === "processing") {
      return '<div style="margin-top:8px;padding:8px;border:1px solid #90cdf4;background:#ebf8ff;border-radius:6px;font-size:11px;color:#2a4365;"><b>Kommo OAuth:</b> processando retorno de autenticação...</div>';
    }
    if (kommoOauthState.error) {
      return '<div style="margin-top:8px;padding:8px;border:1px solid #feb2b2;background:#fff5f5;border-radius:6px;font-size:11px;color:#c53030;"><b>Kommo OAuth:</b> ' +
        escapeHtml(kommoOauthState.error) +
        "</div>";
    }
    return '<div style="margin-top:8px;padding:8px;border:1px solid #feb2b2;background:#fff5f5;border-radius:6px;font-size:11px;color:#c53030;"><b>Kommo OAuth:</b> não conectado.</div>';
  };

  var getSettingsTab = function () {
    try {
      return localStorage.getItem(SETTINGS_TAB_KEY) || "config";
    } catch (e) {
      return "config";
    }
  };

  var setSettingsTab = function (tab) {
    try {
      localStorage.setItem(SETTINGS_TAB_KEY, tab === "auth" ? "auth" : "config");
    } catch (e) {}
  };

  var buildMappingRowsHtml = function () {
    var rows = teamState.mappings && teamState.mappings.length ? teamState.mappings : [{}];
    var members = teamState.members || [];
    var kommoUsers = teamState.kommoUsers || [];
    var html = "";
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i] || {};
      var kommoOpts = '<option value="">— Usuário Kommo —</option>';
      var seenKommoOptionIds = {};
      var seenKommoOptionNames = {};
      for (var k = 0; k < kommoUsers.length; k++) {
        var ku = kommoUsers[k];
        if (seenKommoOptionIds[ku.id]) continue;
        var kommoNameKey = normalizeKommoLabelKey(ku.name);
        if (kommoNameKey && seenKommoOptionNames[kommoNameKey]) continue;
        seenKommoOptionIds[ku.id] = true;
        if (kommoNameKey) seenKommoOptionNames[kommoNameKey] = true;
        var sel =
          Number(row.kommo_user_id) === Number(ku.id) ? " selected" : "";
        kommoOpts +=
          '<option value="' +
          escapeHtml(String(ku.id)) +
          '"' +
          sel +
          ">" +
          escapeHtml(ku.name) +
          "</option>";
      }
      var coachOpts = '<option value="">— Membro Coach Pro —</option>';
      for (var m = 0; m < members.length; m++) {
        var mem = members[m];
        var sel2 =
          String(row.coachpro_user_id) === String(mem.user_id) ? " selected" : "";
        coachOpts +=
          '<option value="' +
          escapeHtml(mem.user_id) +
          '" data-email="' +
          escapeHtml(mem.email) +
          '"' +
          sel2 +
          ">" +
          escapeHtml(mem.label || mem.email) +
          "</option>";
      }
      html +=
        '<div class="wt-map-row" data-index="' +
        i +
        '" style="display:flex;gap:6px;align-items:center;margin-bottom:8px;">' +
        '<select class="wt-map-coach" style="flex:1;min-width:0;padding:6px;font-size:11px;border:1px solid #cbd5e0;border-radius:4px;">' +
        coachOpts +
        "</select>" +
        '<select class="wt-map-kommo" style="flex:1;min-width:0;padding:6px;font-size:11px;border:1px solid #cbd5e0;border-radius:4px;">' +
        kommoOpts +
        "</select>" +
        '<button type="button" class="wt-map-remove" title="Remover" style="border:none;background:#fed7d7;color:#c53030;width:28px;height:28px;border-radius:4px;cursor:pointer;font-weight:bold;">×</button>' +
        "</div>";
    }
    return html;
  };

  var buildMembersListHtml = function () {
    var members = teamState.members || [];
    if (!members.length) {
      return '<p style="font-size:10px;color:#718096;margin:8px 0 0;">Nenhum membro cadastrado ainda.</p>';
    }
    var html = '<ul style="margin:8px 0 0;padding:0;list-style:none;">';
    for (var i = 0; i < members.length; i++) {
      var m = members[i];
      html +=
        '<li style="padding:6px 0;border-bottom:1px solid #edf2f7;font-size:11px;color:#2d3748;">' +
        escapeHtml(m.label || m.email || m.user_id) +
        (m.role === "owner"
          ? ' <span style="color:#718096;">(Administrador)</span>'
          : "") +
        "</li>";
    }
    html += "</ul>";
    return html;
  };

  var buildCreateMemberSection = function () {
    if (!teamState.canCreateMembers) return "";
    return (
      '<div style="margin-top:14px;padding:10px;border:1px solid #c6f6d5;border-radius:8px;background:#f0fff4;">' +
      '<div style="font-weight:bold;font-size:12px;color:#22543d;margin-bottom:4px;">Usuários associados (equipe Coach Pro)</div>' +
      '<p style="font-size:10px;color:#276749;margin:0 0 10px;line-height:1.4;">Como dono da conta, crie membros que entrarão com e-mail e senha no login Coach Pro (igual ao app).</p>' +
      buildMembersListHtml() +
      '<div style="margin-top:10px;display:flex;flex-direction:column;gap:6px;">' +
      '<input type="email" id="wt-new-member-email" placeholder="E-mail do membro" style="padding:8px;font-size:11px;border:1px solid #cbd5e0;border-radius:4px;" />' +
      '<input type="password" id="wt-new-member-password" placeholder="Senha inicial (mín. 6 caracteres)" style="padding:8px;font-size:11px;border:1px solid #cbd5e0;border-radius:4px;" />' +
      '<button type="button" id="wt-btn-create-member" style="padding:10px;background:#1a1a1a;color:#fff;border:none;border-radius:6px;font-size:12px;font-weight:bold;cursor:pointer;">+ Criar usuário associado</button>' +
      "</div>" +
      '<div id="wt-create-member-status" style="margin-top:6px;font-size:10px;color:#4a5568;"></div>' +
      "</div>"
    );
  };

  var buildUserMappingSection = function () {
    if (!teamState.canManageMappings) {
      if (teamState.error) {
        return (
          '<div style="margin-top:12px;padding:10px;border:1px solid #feb2b2;border-radius:6px;background:#fff5f5;font-size:11px;color:#c53030;">' +
          "<b>Equipe:</b> " +
          escapeHtml(teamState.error) +
          "</div>"
        );
      }
      return (
        '<div style="margin-top:12px;padding:10px;border:1px solid #e2e8f0;border-radius:6px;background:#fff;font-size:11px;color:#4a5568;">' +
        "<b>Equipe Coach Pro:</b> apenas o administrador da conta (com plano ativo) ou quem tem permissão de equipe pode gerir usuários aqui." +
        "</div>"
      );
    }
    return (
      '<div style="margin-top:14px;padding:10px;border:1px solid #e2e8f0;border-radius:8px;background:#fff;">' +
      '<div style="font-weight:bold;font-size:12px;color:#2d3748;margin-bottom:4px;">Associar usuários Kommo</div>' +
      '<p style="font-size:10px;color:#718096;margin:0 0 10px;line-height:1.4;">Associe membros do Coach Pro aos usuários do Kommo CRM. Assim cada vendedor no Kommo usa os créditos e o histórico do membro correto.</p>' +
      '<div style="display:flex;gap:6px;font-size:10px;font-weight:bold;color:#4a5568;margin-bottom:6px;">' +
      '<span style="flex:1;">Usuário Coach Pro</span>' +
      '<span style="flex:1;">Usuário Kommo</span>' +
      '<span style="width:28px;"></span></div>' +
      '<div id="wt-user-mappings-list">' +
      buildMappingRowsHtml() +
      "</div>" +
      '<div style="display:flex;gap:8px;margin-top:8px;">' +
      '<button type="button" id="wt-btn-add-mapping" style="flex:1;padding:8px;background:#edf2f7;border:1px solid #cbd5e0;border-radius:6px;font-size:11px;cursor:pointer;">+ Adicionar associação</button>' +
      '<button type="button" id="wt-btn-save-mappings" style="flex:1;padding:8px;background:#00aeef;color:#fff;border:none;border-radius:6px;font-size:11px;font-weight:bold;cursor:pointer;">Salvar associações</button>' +
      "</div>" +
      '<div id="wt-mapping-status" style="margin-top:6px;font-size:10px;color:#4a5568;"></div>' +
      "</div>"
    );
  };

  var buildAuthorizationTabHtml = function () {
    var auth = readAuthSession();
    var lines = "";
    if (teamState.mappings && teamState.mappings.length) {
      for (var i = 0; i < teamState.mappings.length; i++) {
        var m = teamState.mappings[i];
        lines +=
          '<div style="padding:10px 0;border-bottom:1px solid #edf2f7;font-size:11px;color:#2d3748;">' +
          "<b>" +
          escapeHtml(m.kommo_user_name || "Kommo " + m.kommo_user_id) +
          "</b><br>" +
          '<span style="color:#718096;">Coach Pro: ' +
          escapeHtml(m.coachpro_email || m.coachpro_user_id) +
          "</span></div>";
      }
    } else {
      lines =
        '<p style="font-size:11px;color:#718096;">Nenhuma associação salva ainda. Na aba Configurações, associe usuários Kommo aos membros Coach Pro.</p>';
    }
    return (
      '<div style="padding:4px 0;font-size:11px;color:#4a5568;line-height:1.45;">' +
      "<p>O OAuth da Kommo (aba <b>Autorização</b> nativa do Kommo) garante acesso da integração à conta. Aqui você vê as associações Coach Pro ↔ Kommo configuradas neste widget.</p>" +
      (auth
        ? '<p style="color:#276749;">Sessão Coach Pro ativa: ' +
          escapeHtml(auth.user_email || "") +
          "</p>"
        : '<p style="color:#c05621;">Nenhuma sessão Coach Pro neste navegador.</p>') +
      '<div style="margin-top:10px;border:1px solid #e2e8f0;border-radius:6px;padding:8px;background:#fafafa;">' +
      lines +
      "</div>" +
      "</div>"
    );
  };

  var buildSettingsMarkup = function () {
    var auth = readAuthSession();
    var tab = getSettingsTab();
    var tabConfigStyle =
      tab === "config"
        ? "border-bottom:2px solid #00aeef;color:#00aeef;font-weight:bold;"
        : "color:#718096;";
    var tabAuthStyle =
      tab === "auth"
        ? "border-bottom:2px solid #00aeef;color:#00aeef;font-weight:bold;"
        : "color:#718096;";
    var configPanel =
      tab === "config"
        ? ""
        : ' style="display:none;"';
    var authPanel =
      tab === "auth" ? "" : ' style="display:none;"';

    return (
      '<div class="wt-coachpro-custom-settings" style="padding:12px;font-family:sans-serif;font-size:12px;color:#333;margin-bottom:12px;border:1px solid #e2e8f0;border-radius:8px;background:#fafafa;">' +
      '<div style="display:flex;gap:16px;border-bottom:1px solid #e2e8f0;margin-bottom:12px;">' +
      '<button type="button" class="wt-tab-btn" data-tab="config" style="padding:8px 4px;border:none;background:transparent;cursor:pointer;font-size:12px;' +
      tabConfigStyle +
      '">Configurações</button>' +
      '<button type="button" class="wt-tab-btn" data-tab="auth" style="padding:8px 4px;border:none;background:transparent;cursor:pointer;font-size:12px;' +
      tabAuthStyle +
      '">Autorização</button>' +
      "</div>" +
      '<div id="wt-tab-config"' +
      configPanel +
      ">" +
      '<div style="font-weight:bold;margin-bottom:10px;color:#00aeef;">Coach Pro — CRM Kommo</div>' +
      formatCoachProSummary(auth) +
      formatKommoOAuthSummary() +
      '<button type="button" id="wt-settings-btn-coachpro-auth" style="margin-top:10px;width:100%;padding:10px;background:#1a1a1a;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:bold;font-size:12px;">' +
      (auth ? "Reautenticar na Coach Pro" : "Entrar na Coach Pro") +
      "</button>" +
      '<button type="button" id="wt-settings-btn-kommo-oauth" style="margin-top:8px;width:100%;padding:10px;background:#0f62fe;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:bold;font-size:12px;">Autenticar com a Kommo OAuth</button>' +
      (teamState.error
        ? '<div style="margin-top:8px;padding:8px;border:1px solid #feb2b2;background:#fff5f5;border-radius:6px;font-size:10px;color:#c53030;">' +
          escapeHtml(teamState.error) +
          "</div>"
        : "") +
      buildCreateMemberSection() +
      buildUserMappingSection() +
      '<p style="font-size:10px;color:#718096;margin-top:10px;line-height:1.35;">1) Administrador: login Coach Pro + OAuth Kommo + webhook. 2) Associar membros da equipe aos usuários Kommo. 3) Cada membro pode entrar com seu login Coach Pro no widget para analisar.</p>' +
      "</div>" +
      '<div id="wt-tab-auth"' +
      authPanel +
      ">" +
      buildAuthorizationTabHtml() +
      "</div>" +
      buildComplianceFooterHtml() +
      "</div>"
    );
  };

  var collectMappingsFromDom = function () {
    var mappings = [];
    $("#wt-user-mappings-list .wt-map-row").each(function () {
      var $row = $(this);
      var kommoId = Number($row.find(".wt-map-kommo").val());
      var coachId = trimStr($row.find(".wt-map-coach").val());
      var coachEmail = trimStr(
        $row.find(".wt-map-coach option:selected").attr("data-email"),
      );
      if (!Number.isFinite(kommoId) || kommoId <= 0 || !coachId) return;
      var kommoName = trimStr($row.find(".wt-map-kommo option:selected").text());
      mappings.push({
        kommo_user_id: kommoId,
        kommo_user_name: kommoName,
        coachpro_user_id: coachId,
        coachpro_email: coachEmail,
      });
    });
    return mappings;
  };

  var mountSettingsPanel = function () {
    var $custom = $("#_custom_content").first();
    var $input = $('input[name="kommo_instance_webhook_url"]').first();
    var $row = $input
      .closest(".widget_settings_block__item,.widget-settings__field,.widget_settings__field,.widget-settings__row,.integration-settings__field,.settings-widget__row,.fields__row,.form-group,tr")
      .first();
    if (!$row.length) $row = $input.parent();
    if ($custom.length) {
      $("#" + INJECT_MARKER_ID).remove();
      $custom.html(buildSettingsMarkup());
      return true;
    }
    if (!$input.length) return false;
    var $marker = $("#" + INJECT_MARKER_ID);
    if (!$marker.length) {
      $row.after('<div id="' + INJECT_MARKER_ID + '" style="margin-top:12px;"></div>');
      $marker = $("#" + INJECT_MARKER_ID);
    }
    $marker.html(buildSettingsMarkup()).insertAfter($row);
    return true;
  };

  var validateAuthConfigured = function (settings) {
    if (!trimStr(settings.kommo_instance_webhook_url)) {
      return "Configure o webhook no campo Webhook Kommo CRM.";
    }
    if (!kommoOauthState.connected) {
      return "Conecte o OAuth da Kommo (botão azul) antes de analisar.";
    }
    var session = readAuthSession();
    if (!session || !session.access_token) {
      var kommoUser = getCurrentKommoUser();
      if (kommoUser.id && findMappingForKommoUser(kommoUser.id)) {
        return null;
      }
      return "Entre na Coach Pro (Configurações) ou peça ao administrador para associar seu usuário Kommo.";
    }
    if (teamState.account && teamState.account.can_run_analysis === false) {
      return "Seu usuário não tem permissão para analisar. Peça ao administrador em Equipe no app Coach Pro.";
    }
    return null;
  };

  var parseLeadName = function () {
    try {
      var card = APP.data.current_card;
      if (card && card.name) return trimStr(card.name);
    } catch (e) {}
    return "";
  };

  var getCurrentLeadId = function () {
    try {
      var card = APP.data.current_card;
      var leadId = Number(card && card.id);
      return Number.isFinite(leadId) && leadId > 0 ? leadId : 0;
    } catch (e) {
      return 0;
    }
  };

  var buildAnalysisCacheKey = function (leadId) {
    var subdomain = detectKommoSubdomain() || "default";
    return ANALYSIS_CACHE_KEY_PREFIX + ":" + subdomain + ":" + String(leadId || 0);
  };

  var saveLeadAnalysisCache = function (leadId, output) {
    if (!leadId || !output || typeof output !== "object") return;
    try {
      localStorage.setItem(
        buildAnalysisCacheKey(leadId),
        JSON.stringify({
          lead_id: leadId,
          saved_at: new Date().toISOString(),
          output: output,
        }),
      );
    } catch (e) {}
  };

  var readLeadAnalysisCache = function (leadId) {
    if (!leadId) return null;
    try {
      var raw = localStorage.getItem(buildAnalysisCacheKey(leadId));
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.output || typeof parsed.output !== "object") return null;
      return parsed;
    } catch (e) {
      return null;
    }
  };

  var renderCachedLeadAnalysisIfAny = function () {
    var leadId = getCurrentLeadId();
    if (!leadId) return;
    var cached = readLeadAnalysisCache(leadId);
    if (!cached || !cached.output) return;
    var $result = $("#wt-analysis-result");
    if (!$result.length) return;
    var info = cached.saved_at
      ? '<div style="margin-top:8px;font-size:10px;color:#2f855a;">🟢 Última análise carregada automaticamente (' +
        escapeHtml(new Date(cached.saved_at).toLocaleString("pt-BR")) +
        ").</div>"
      : "";
    $result.html(renderDetailedAnalysisHtml(cached.output) + info);
  };

  var renderDetailedAnalysisHtml = function (output) {
    if (!output || typeof output !== "object") {
      return '<div style="white-space:pre-wrap;">Sem saída de análise detalhada.</div>';
    }
    var bant = output.bant && typeof output.bant === "object" ? output.bant : {};
    return (
      '<div style="font-size:12px;color:#1f2937;line-height:1.45;background:#f0fff4;border:1px solid #9ae6b4;border-radius:8px;padding:10px;">' +
      '<div style="margin-bottom:8px;color:#22543d;"><b>🧠 Perfil DISC:</b><br>' +
      escapeHtml(output.perfil_disc || "Não identificado") +
      "</div>" +
      '<div style="margin-bottom:8px;color:#22543d;"><b>📊 BANT:</b><br>' +
      "- Budget: " +
      escapeHtml(bant.budget || "Não identificado") +
      "<br>- Authority: " +
      escapeHtml(bant.authority || "Não identificado") +
      "<br>- Need: " +
      escapeHtml(bant.need || "Não identificado") +
      "<br>- Timeline: " +
      escapeHtml(bant.timeline || "Não identificado") +
      "</div>" +
      '<div style="margin-bottom:8px;color:#22543d;"><b>🎯 Dor real:</b><br>' +
      escapeHtml(output.dor_real || "Não identificada") +
      "</div>" +
      '<div style="margin-bottom:8px;color:#22543d;"><b>⚠️ Erros de conversão:</b><br>' +
      escapeHtml(output.erros_conversao || "Não identificado") +
      "</div>" +
      '<div style="color:#22543d;"><b>✅ Próxima ação:</b><br>' +
      escapeHtml(output.proxima_acao || "Não identificada") +
      "</div>" +
      "</div>"
    );
  };

  var bindSettingsButtons = function () {
    $(document)
      .off("click" + EVT_NS, "#wt-settings-btn-coachpro-auth")
      .on("click" + EVT_NS, "#wt-settings-btn-coachpro-auth", function () {
        openCoachProAuthPopup();
      });
    $(document)
      .off("click" + EVT_NS, "#wt-settings-btn-kommo-oauth")
      .on("click" + EVT_NS, "#wt-settings-btn-kommo-oauth", function () {
        openKommoOAuthPopup();
      });
    $(document)
      .off("click" + EVT_NS, ".wt-tab-btn")
      .on("click" + EVT_NS, ".wt-tab-btn", function () {
        var tab = $(this).attr("data-tab") || "config";
        setSettingsTab(tab);
        scheduleMountSettings();
      });
    $(document)
      .off("click" + EVT_NS, "#wt-btn-add-mapping")
      .on("click" + EVT_NS, "#wt-btn-add-mapping", function () {
        teamState.mappings = collectMappingsFromDom();
        teamState.mappings.push({});
        $("#wt-user-mappings-list").html(buildMappingRowsHtml());
      });
    $(document)
      .off("click" + EVT_NS, ".wt-map-remove")
      .on("click" + EVT_NS, ".wt-map-remove", function () {
        teamState.mappings = collectMappingsFromDom();
        var idx = Number($(this).closest(".wt-map-row").attr("data-index"));
        if (Number.isFinite(idx)) teamState.mappings.splice(idx, 1);
        if (!teamState.mappings.length) teamState.mappings = [{}];
        $("#wt-user-mappings-list").html(buildMappingRowsHtml());
      });
    $(document)
      .off("click" + EVT_NS, "#wt-btn-create-member")
      .on("click" + EVT_NS, "#wt-btn-create-member", function () {
        var $status = $("#wt-create-member-status");
        var email = trimStr($("#wt-new-member-email").val());
        var password = trimStr($("#wt-new-member-password").val());
        if (!email || email.indexOf("@") < 1) {
          $status.html('<span style="color:#c53030;">Informe um e-mail válido.</span>');
          return;
        }
        if (password.length < 6) {
          $status.html('<span style="color:#c53030;">Senha com pelo menos 6 caracteres.</span>');
          return;
        }
        var auth = readAuthSession();
        $status.text("Criando usuário…");
        $.ajax({
          url: TEAM_MEMBERS_URL,
          method: "POST",
          timeout: 25000,
          headers: buildAuthHeaders(auth),
          contentType: "application/json",
          dataType: "json",
          data: JSON.stringify({
            email: email,
            password: password,
            can_run_analysis: true,
            can_view_sessions: true,
            can_view_dashboard: true,
          }),
          success: function (res) {
            if (res && res.members && res.members.length) {
              teamState.members = normalizeMembersForDropdown(
                res.members,
                teamState.account,
              );
            } else {
              loadAccountMembersFull(function () {
                scheduleMountSettings();
              });
              return;
            }
            $("#wt-new-member-email").val("");
            $("#wt-new-member-password").val("");
            $status.html('<span style="color:#276749;">Usuário criado com sucesso.</span>');
            scheduleMountSettings();
          },
          error: function (xhr) {
            var msg =
              (xhr && xhr.responseJSON && xhr.responseJSON.error) ||
              "Falha ao criar usuário.";
            $status.html('<span style="color:#c53030;">' + escapeHtml(msg) + "</span>");
          },
        });
      });
    $(document)
      .off("click" + EVT_NS, "#wt-btn-save-mappings")
      .on("click" + EVT_NS, "#wt-btn-save-mappings", function () {
        var $status = $("#wt-mapping-status");
        var mappings = collectMappingsFromDom();
        $status.text("Salvando…");
        saveUserMappings(mappings, function (err) {
          if (err) {
            $status.html('<span style="color:#c53030;">' + escapeHtml(err) + "</span>");
            return;
          }
          $status.html('<span style="color:#276749;">Associações salvas.</span>');
        });
      });
  };

  var scheduleMountSettings = function () {
    var tries = 0;
    var tick = function () {
      var afterPaint = function () {
        var auth = readAuthSession();
        if (teamState.canManageMappings && !teamState.kommoUsers.length && auth) {
          loadKommoUsersForMapping(function () {
            $("#wt-user-mappings-list").html(buildMappingRowsHtml());
          });
        }
        bindSettingsButtons();
      };
      loadTeamBootstrap(function () {
        loadAccountMembersFull(function () {
          if (mountSettingsPanel()) {
            afterPaint();
            return;
          }
          tries += 1;
          if (tries < 80) window.setTimeout(tick, 120);
        });
      });
    };
    tick();
  };

  var bindBridgeMessages = function () {
    if (window.__coachproKommoBridgeBound) return;
    window.__coachproKommoBridgeBound = true;
    window.addEventListener("message", function (ev) {
      try {
        var data = ev.data || {};
        if (data.type === BRIDGE_MSG_TYPE && data.payload && ev.origin === COACHPRO_APP_ORIGIN) {
          saveAuthSession(data.payload);
          $(document).trigger("coachpro:kommo-auth-updated");
          teamState.loaded = false;
          return;
        }
        if (data.type === KOMMO_OAUTH_MSG_TYPE && data.payload) {
          if (data.payload.ok) {
            kommoOauthState.connected = false;
            kommoOauthState.status = "processing";
            kommoOauthState.error = "";
            refreshKommoOAuthStatusWithRetry(1, 10);
          } else {
            kommoOauthState.connected = false;
            kommoOauthState.status = "missing";
            kommoOauthState.error = trimStr(data.payload.error) || "Falha ao concluir OAuth Kommo.";
            scheduleMountSettings();
          }
          $(document).trigger("coachpro:kommo-oauth-updated");
        }
      } catch (e) {}
    });
  };

  var CustomWidget = function () {
    var self = this;
    this.callbacks = {
      render: function () {
        bindBridgeMessages();
        self.render_template(
          {
            caption: { class_name: "wt-widget-caption" },
            body: "",
            render:
              '<div style="padding:15px;background:#fff;border:1px solid #e1e1e1;border-radius:8px;font-family:sans-serif;">' +
              '<h4 style="color:#00aeef;margin:0 0 10px 0;">Coach Pro AI</h4>' +
              '<div id="wt-analysis-result" style="font-size:13px;color:#333;line-height:1.4;">Clique para gerar a estratégia de venda para este lead.</div>' +
              '<button id="wt-btn-analyze" type="button" style="width:100%;margin-top:15px;padding:12px;background:#1a1a1a;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:bold;font-size:12px;">ANALISAR AGORA</button>' +
              buildComplianceFooterHtml() +
              "</div>",
          },
          {},
        );
        renderCachedLeadAnalysisIfAny();
        return true;
      },
      init: function () {
        return true;
      },
      bind_actions: function () {
        loadTeamBootstrap(function () {});
        fetchKommoOAuthStatus(function () {
          scheduleMountSettings();
        });
        $(document).on("coachpro:kommo-auth-updated" + EVT_NS, function () {
          fetchKommoOAuthStatus(scheduleMountSettings);
        });
        $(document).on("coachpro:kommo-oauth-updated" + EVT_NS, function () {
          fetchKommoOAuthStatus(scheduleMountSettings);
        });

        $(document)
          .off("click" + EVT_NS, "#wt-btn-analyze")
          .on("click" + EVT_NS, "#wt-btn-analyze", function () {
            var $btn = $(this);
            var $result = $("#wt-analysis-result");
            var settings = self.get_settings();
            var authErr = validateAuthConfigured(settings);
            if (authErr) {
              $result.html('<b style="color:red;">' + escapeHtml(authErr) + "</b>");
              return;
            }
            var session = readAuthSession();
            var feedEl = document.querySelector(
              ".js-card-feed, .feed__list, .js-feed-container, .card-main-feed, #feed-container",
            );
            var historico = feedEl ? String(feedEl.innerText || "").replace(/\u0000/g, "").trim() : "";
            if (!historico || historico.length < 10) {
              $result.html('<b style="color:orange;">Role o feed do lead e tente novamente.</b>');
              return;
            }

            var leadId = APP.data.current_card.id;
            var subdomain = detectKommoSubdomain();
            var kommoUser = getCurrentKommoUser();
            var workspaceUserId =
              (teamState.account && teamState.account.workspace_user_id) ||
              (session && session.user_id ? String(session.user_id) : "");
            var idempotencyKey =
              "kommo_widget:" +
              (workspaceUserId || "anon") +
              ":" +
              leadId +
              ":" +
              new Date().toISOString();
            $btn.prop("disabled", true).text("ESCANEANDO...");
            $result.html("<div>Lendo conversa visível e processando...</div>");

            var runAnalyze = function (activeSession, retryAllowed) {
              var unlockOnComplete = true;
              var headers = {};
              if (activeSession && activeSession.access_token) {
                headers.Authorization = "Bearer " + activeSession.access_token;
                headers["X-CoachPro-Refresh-Token"] =
                  activeSession.refresh_token || "";
              }
              $.ajax({
                url: ANALYZE_URL,
                method: "POST",
                timeout: 45000,
                headers: headers,
                contentType: "application/json",
                data: JSON.stringify({
                  lead_id: leadId,
                  lead_name: parseLeadName(),
                  historico_bruto: historico,
                  idempotency_key: idempotencyKey,
                  user_id: activeSession && activeSession.user_id ? activeSession.user_id : "",
                  refresh_token:
                    activeSession && activeSession.refresh_token
                      ? activeSession.refresh_token
                      : "",
                  kommo_subdomain: subdomain,
                  kommo_referer: window.location.hostname,
                  kommo_user_id: kommoUser.id || null,
                }),
                success: function (res) {
                  var data = typeof res === "string" ? JSON.parse(res) : res;
                  if (data && data.refreshed_session && data.refreshed_session.access_token) {
                    saveAuthSession(data.refreshed_session);
                  }
                  if (data && data.output) {
                    saveLeadAnalysisCache(leadId, data.output);
                    var persistInfo = "";
                    if (data.analysis_saved) {
                      persistInfo =
                        '<div style="margin-top:8px;font-size:10px;color:#2f855a;">✅ Análise gravada no Coach Pro. Ao abrir este lead no app, o histórico já estará disponível.</div>';
                    } else if (data.persistence_error) {
                      persistInfo =
                        '<div style="margin-top:8px;font-size:10px;color:#c53030;">⚠️ Não foi possível gravar no Coach Pro: ' +
                        escapeHtml(String(data.persistence_error)) +
                        "</div>";
                    } else {
                      persistInfo =
                        '<div style="margin-top:8px;font-size:10px;color:#c05621;">⚠️ A análise não foi confirmada no banco do Coach Pro.</div>';
                    }
                    $result.html(
                      renderDetailedAnalysisHtml(data.output) + persistInfo,
                    );
                  } else {
                    $result.html(
                      '<div style="white-space:pre-wrap;">' +
                        escapeHtml(JSON.stringify(data)) +
                        "</div>",
                    );
                  }
                },
                error: function (xhr, status) {
                  if (status === "timeout") {
                    $result.html(
                      '<b style="color:orange;">A análise demorou além do limite do widget.</b>',
                    );
                    return;
                  }

                  var msg = "Erro ao analisar lead.";
                  if (xhr && xhr.responseJSON && xhr.responseJSON.error) {
                    msg = xhr.responseJSON.error;
                  }
                  var needsRefresh =
                    retryAllowed &&
                    (msg.toLowerCase().indexOf("jwt inválido") >= 0 ||
                      msg.toLowerCase().indexOf("jwt inválido ou expirado") >= 0 ||
                      msg.toLowerCase().indexOf("expirado") >= 0);
                  if (
                    needsRefresh &&
                    activeSession &&
                    activeSession.refresh_token
                  ) {
                    unlockOnComplete = false;
                    $btn.prop("disabled", true).text("RENOVANDO SESSÃO...");
                    refreshCoachProSession(function (refreshErr, refreshed) {
                      if (refreshErr || !refreshed || !refreshed.access_token) {
                        $result.html(
                          '<b style="color:red;">' +
                            escapeHtml(
                              refreshErr ||
                                "Sessão expirada. Faça login novamente no widget.",
                            ) +
                            "</b>",
                        );
                        $btn.prop("disabled", false).text("REANALISAR");
                        return;
                      }
                      $btn.prop("disabled", true).text("REANALISANDO...");
                      runAnalyze(refreshed, false);
                    });
                    return;
                  }

                  $result.html('<b style="color:red;">' + escapeHtml(msg) + "</b>");
                },
                complete: function () {
                  if (unlockOnComplete) {
                    $btn.prop("disabled", false).text("REANALISAR");
                  }
                },
              });
            };
            runAnalyze(session || null, true);
          });
        return true;
      },
      settings: function () {
        fetchKommoOAuthStatus(scheduleMountSettings);
        return true;
      },
      advancedSettings: function () {
        self.render_template(
          {
            caption: { class_name: "wt-coachpro-advanced-caption" },
            body: "",
            render:
              '<div class="wt-coachpro-advanced-settings" style="padding:8px 4px 28px;max-width:640px;font-family:sans-serif;">' +
              '<p style="font-size:12px;color:#4a5568;">Conecte Coach Pro e Kommo OAuth aqui se necessário.</p>' +
              buildSettingsMarkup() +
              "</div>",
          },
          {},
        );
        bindSettingsButtons();
        return true;
      },
      onSave: function () {
        return true;
      },
      destroy: function () {
        $(document).off("click" + EVT_NS);
        $(document).off("coachpro:kommo-auth-updated" + EVT_NS);
        $(document).off("coachpro:kommo-oauth-updated" + EVT_NS);
        return true;
      },
    };
    return this;
  };

  return CustomWidget;
});
