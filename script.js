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

  var kommoOauthState = {
    connected: false,
    status: "missing",
    subdomain: "",
    error: "",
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
      alert("Faça login na Coach Pro antes de conectar o OAuth da Kommo.");
      return;
    }
    if (!subdomain) {
      alert("Subdomínio Kommo não detectado.");
      return;
    }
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

  var formatCoachProSummary = function (auth) {
    if (!auth) {
      return '<div style="padding:10px;border:1px dashed #ccc;border-radius:6px;background:#fafafa;font-size:11px;color:#555;"><b>Coach Pro:</b> não autenticado.</div>';
    }
    return (
      '<div style="padding:10px;border:1px solid #c6f6d5;border-radius:6px;background:#f0fff4;font-size:11px;color:#22543d;line-height:1.45;">' +
      "<div><b>E-mail:</b> " +
      escapeHtml(auth.user_email || "—") +
      "</div>" +
      "<div><b>User ID:</b> " +
      escapeHtml(auth.user_id || "—") +
      "</div>" +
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

  var buildSettingsMarkup = function () {
    var auth = readAuthSession();
    return (
      '<div class="wt-coachpro-custom-settings" style="padding:12px;font-family:sans-serif;font-size:12px;color:#333;margin-bottom:12px;border:1px solid #e2e8f0;border-radius:8px;background:#fafafa;">' +
      '<div style="font-weight:bold;margin-bottom:10px;color:#00aeef;">Coach Pro — autenticação dupla</div>' +
      formatCoachProSummary(auth) +
      formatKommoOAuthSummary() +
      '<button type="button" id="wt-settings-btn-coachpro-auth" style="margin-top:10px;width:100%;padding:10px;background:#1a1a1a;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:bold;font-size:12px;">' +
      (auth ? "Reautenticar na Coach Pro" : "Entrar na Coach Pro") +
      "</button>" +
      '<button type="button" id="wt-settings-btn-kommo-oauth" style="margin-top:8px;width:100%;padding:10px;background:#0f62fe;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:bold;font-size:12px;">Autenticar com a Kommo OAuth</button>' +
      '<p style="font-size:10px;color:#718096;margin-top:8px;line-height:1.35;">Configuração inicial (uma vez): 1) Login Coach Pro 2) Autenticar com a Kommo OAuth 3) Salvar webhook. Após isso, os demais usuários da conta Kommo podem usar o widget sem reautenticar.</p>' +
      buildComplianceFooterHtml() +
      "</div>"
    );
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
    var auth = readAuthSession();
    if (!auth || !auth.access_token) {
      return "Faça login na Coach Pro (Configurações do widget).";
    }
    if (!kommoOauthState.connected) {
      return "Conecte o OAuth da Kommo (botão azul) antes de analisar.";
    }
    return null;
  };

  var parseLeadName = function () {
    try {
      var card = AMOCRM.data.current_card;
      if (card && card.name) return trimStr(card.name);
    } catch (e) {}
    return "";
  };

  var getCurrentLeadId = function () {
    try {
      var card = AMOCRM.data.current_card;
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
    $result.html(renderDetailedAnalysisHtml(cached.output, { fallback_used: false }) + info);
  };

  var renderDetailedAnalysisHtml = function (output, meta) {
    if (!output || typeof output !== "object") {
      return '<div style="white-space:pre-wrap;">Sem saída de análise detalhada.</div>';
    }
    var bant = output.bant && typeof output.bant === "object" ? output.bant : {};
    var fallbackBanner =
      meta && meta.fallback_used
        ? '<div style="margin-bottom:8px;padding:8px;border:1px solid #f6ad55;background:#fffaf0;border-radius:6px;font-size:11px;color:#9c4221;">Análise gerada com fallback da IA. Revise os pontos manualmente.</div>'
        : "";
    return (
      fallbackBanner +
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
  };

  var scheduleMountSettings = function () {
    var tries = 0;
    var tick = function () {
      if (mountSettingsPanel()) {
        bindSettingsButtons();
        return;
      }
      tries += 1;
      if (tries < 80) window.setTimeout(tick, 120);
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

  var analyzeInFlight = false;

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
            if (analyzeInFlight) return;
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

            var leadId = AMOCRM.data.current_card.id;
            var subdomain = detectKommoSubdomain();
            var idempotencyKey = "kommo:" + leadId + ":" + new Date().toISOString();
            analyzeInFlight = true;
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
                timeout: 90000,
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
                }),
                success: function (res) {
                  var data = typeof res === "string" ? JSON.parse(res) : res;
                  if (data && data.refreshed_session && data.refreshed_session.access_token) {
                    saveAuthSession(data.refreshed_session);
                  }
                  if (data && data.output) {
                    saveLeadAnalysisCache(leadId, data.output);
                    $result.html(
                      renderDetailedAnalysisHtml(data.output, {
                        fallback_used: !!(data && data.fallback_used),
                      }),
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
                  analyzeInFlight = false;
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
