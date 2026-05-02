define(['jquery', 'underscore', 'twigjs'], function($, _, Twig) {
    var EVT_NS = '.coachprowidget';

    function escapeHtml(value) {
        if (value == null) {
            return '';
        }
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function randomNonce() {
        return String(Date.now()) + '-' + String(Math.random()).slice(2, 12);
    }

    function getKommoContext() {
        var accountId = '';
        var userId = '';

        try {
            if (AMOCRM && AMOCRM.constant) {
                var account = AMOCRM.constant('account');
                var user = AMOCRM.constant('user');
                accountId = account && account.id ? String(account.id) : '';
                userId = user && user.id ? String(user.id) : '';
            }
        } catch (e) {}

        return {
            accountId: accountId,
            userId: userId
        };
    }

    function computeHmacSha256(secret, message, onDone) {
        if (!secret || !window.crypto || !window.crypto.subtle || typeof TextEncoder === 'undefined') {
            onDone('');
            return;
        }

        var encoder = new TextEncoder();
        var keyData = encoder.encode(secret);
        var msgData = encoder.encode(message);

        window.crypto.subtle.importKey(
            'raw',
            keyData,
            { name: 'HMAC', hash: 'SHA-256' },
            false,
            ['sign']
        ).then(function(key) {
            return window.crypto.subtle.sign('HMAC', key, msgData);
        }).then(function(signature) {
            var bytes = new Uint8Array(signature);
            var hex = '';
            for (var i = 0; i < bytes.length; i++) {
                var part = bytes[i].toString(16);
                hex += part.length === 1 ? '0' + part : part;
            }
            onDone(hex);
        }).catch(function() {
            onDone('');
        });
    }

    var CustomWidget = function() {
        var self = this;
        this.callbacks = {
            render: function() {
                self.render_template({
                    caption: { class_name: 'wt-widget-caption' },
                    body: '',
                    render: '<div style="padding: 15px; background: #fff; border: 1px solid #e1e1e1; border-radius: 8px; font-family: sans-serif;">' +
                            '<h4 style="color: #00aeef; margin: 0 0 10px 0; display: flex; align-items: center;">🚀 Coach Pro AI</h4>' +
                            '<div id="wt-analysis-result" style="font-size: 13px; color: #333; line-height: 1.4;">' +
                            'Clique para gerar a estratégia de venda para este lead.</div>' +
                            '<button id="wt-btn-analyze" type="button" style="width: 100%; margin-top: 15px; padding: 12px; background: #1a1a1a; color: #fff; border: none; border-radius: 6px; cursor: pointer; font-weight: bold; font-size: 12px; letter-spacing: 0.5px;">' +
                            'ANALISAR AGORA</button></div>'
                }, {});
                return true;
            },
            init: function() { return true; },
            bind_actions: function() {
                $(document)
                    .off('click' + EVT_NS, '#wt-btn-analyze')
                    .on('click' + EVT_NS, '#wt-btn-analyze', function() {
                    var $btn = $(this);
                    var $resultDiv = $('#wt-analysis-result');
                    var leadId = AMOCRM.data.current_card.id;
                    var settings = self.get_settings();
                    var userId = settings.user_id ? String(settings.user_id).trim() : '';
                    var workspaceId = settings.workspace_id ? String(settings.workspace_id).trim() : '';
                    var webhookUrl = settings.webhook_url;
                    var apiKey = settings.api_key ? String(settings.api_key).trim() : '';
                    var authBootstrapUrl = settings.auth_bootstrap_url ? String(settings.auth_bootstrap_url).trim() : '';
                    var integrationCode = settings.integration_code ? String(settings.integration_code).trim() : 'coachpro_widget';
                    var widgetSecret = settings.widget_secret ? String(settings.widget_secret).trim() : '';

                    if (!webhookUrl) {
                        $resultDiv.html('<b style="color:red;">Erro: Configure a URL do Webhook nas configurações do widget.</b>');
                        return;
                    }
                    if (!userId && !authBootstrapUrl) {
                        $resultDiv.html('<b style="color:red;">Erro: Configure User ID ou auth_bootstrap_url para identificar o usuario no app.</b>');
                        return;
                    }

                    $btn.text('⏳ ESCANEANDO...').prop('disabled', true).css('opacity', '0.7');
                    $resultDiv.html('<div style="text-align:center; padding: 20px;">Lendo conversa visível na tela...</div>');

                    var feedElement = document.querySelector('.js-card-feed, .feed__list, .js-feed-container, .card-main-feed, #feed-container');
                    var historico_texto = feedElement ? feedElement.innerText : '';
                    historico_texto = historico_texto.replace(/\u0000/g, '').trim();

                    if (!historico_texto || historico_texto.length < 10) {
                        $resultDiv.html('<b style="color:orange;">Aviso:</b> Nenhuma conversa de chat foi encontrada na tela atual. Role a tela para cima e tente novamente.');
                        $btn.text('ANALISAR AGORA').prop('disabled', false).css('opacity', '1');
                        return;
                    }

                    var headers = {};
                    if (apiKey && String(apiKey).trim()) {
                        headers.Authorization = 'Bearer ' + String(apiKey).trim();
                        headers['x-coachpro-key'] = String(apiKey).trim();
                    }

                    var analysisTriggeredAt = new Date().toISOString();
                    var idempotencyKey = 'kommo:' + leadId + ':' + analysisTriggeredAt;
                    var leadName = '';
                    if (AMOCRM && AMOCRM.data && AMOCRM.data.current_card && AMOCRM.data.current_card.name) {
                        leadName = AMOCRM.data.current_card.name;
                    }
                    if (!leadName) {
                        leadName = 'Lead ' + leadId;
                    }
                    function renderResult(res) {
                        try {
                            var data = typeof res === 'string' ? JSON.parse(res) : res;
                            var statusCards = '';
                            if (data.analysis_saved === true) {
                                statusCards += '<div style="margin-bottom:8px;padding:8px;border:1px solid #9ae6b4;background:#f0fff4;border-radius:4px;font-size:11px;color:#22543d;">Analise salva no app com sucesso.</div>';
                            } else if (data.analysis_saved === false) {
                                statusCards += '<div style="margin-bottom:8px;padding:8px;border:1px solid #f6ad55;background:#fffaf0;border-radius:4px;font-size:11px;color:#9c4221;">A API respondeu, mas nao confirmou persistencia da analise no app.</div>';
                            }

                            if (data.note_posted === false) {
                                statusCards += '<div style="margin-bottom:8px;padding:8px;border:1px solid #feb2b2;background:#fff5f5;border-radius:4px;font-size:11px;color:#9b2c2c;">A nota nao foi publicada no Kommo para este lead.</div>';
                            }

                            if (data.usage_tracking_error) {
                                statusCards += '<div style="margin-bottom:8px;padding:8px;border:1px solid #fbd38d;background:#fffaf0;border-radius:4px;font-size:11px;color:#9c4221;">Aviso de consumo: ' + escapeHtml(data.usage_tracking_error) + '</div>';
                            }

                            if (data.conversation_id || data.analysis_id) {
                                statusCards += '<div style="margin-bottom:8px;padding:8px;border:1px solid #bee3f8;background:#ebf8ff;border-radius:4px;font-size:11px;color:#2c5282;">conversation_id: ' +
                                    escapeHtml(data.conversation_id || 'n/a') + ' | analysis_id: ' + escapeHtml(data.analysis_id || 'n/a') + '</div>';
                            }

                            if (data.perfil_disc || (data.output && typeof data.output === 'object' && data.output.perfil_disc)) {
                                var output = data.perfil_disc ? data : (data.output || {});
                                var bant = output.bant || {};
                                var perfil = escapeHtml(output.perfil_disc || 'N/A');
                                var budget = escapeHtml(bant.budget != null ? bant.budget : 'N/A');
                                var authority = escapeHtml(bant.authority != null ? bant.authority : 'N/A');
                                var need = escapeHtml(bant.need != null ? bant.need : 'N/A');
                                var timeline = escapeHtml(bant.timeline != null ? bant.timeline : 'N/A');
                                var dorReal = escapeHtml(output.dor_real || 'N/A');
                                var erros = escapeHtml(output.erros_conversao || 'Nenhum identificado.');
                                var proxima = escapeHtml(output.proxima_acao || 'Avance a negociação.');

                                var html = '<div style="margin-top:10px;">' +
                                    '<div style="background:#f4f7f9; border-radius:4px; padding:8px; margin-bottom:8px; border-left:3px solid #00aeef;">' +
                                    '<small style="text-transform:uppercase; color:#666; font-weight:bold; font-size:10px;">Perfil DISC</small><br>' +
                                    '<b>' + perfil + '</b></div>' +
                                    '<div style="display:grid; grid-template-columns: 1fr 1fr; gap:5px; margin-bottom:8px;">' +
                                    '<div style="background:#f0f7ff; padding:5px; border-radius:4px; font-size:11px;"><b>Budget:</b> ' + budget + '</div>' +
                                    '<div style="background:#f0f7ff; padding:5px; border-radius:4px; font-size:11px;"><b>Authority:</b> ' + authority + '</div>' +
                                    '<div style="background:#f0f7ff; padding:5px; border-radius:4px; font-size:11px;"><b>Need:</b> ' + need + '</div>' +
                                    '<div style="background:#f0f7ff; padding:5px; border-radius:4px; font-size:11px;"><b>Timeline:</b> ' + timeline + '</div>' +
                                    '</div>' +
                                    '<div style="margin-bottom:8px; font-size:12px;"><b>Dor Real:</b><br>' + dorReal + '</div>' +
                                    '<div style="background:#fff0f5; padding:8px; border-radius:4px; margin-bottom:8px; border:1px solid #ffccd5; font-size:12px;">' +
                                    '<b style="color:#e00064;">⚠️ Erros de Conversão:</b><br> ' + erros + '</div>' +
                                    '<div style="background:#e6fffa; padding:10px; border-radius:4px; border:1px solid #b2f5ea; font-size:12px;">' +
                                    '<b style="color:#2c7a7b;">🚀 Próxima Ação de Ouro:</b><br>' + proxima + '</div>' +
                                    '</div>';
                                $resultDiv.html(html);
                                if (statusCards) {
                                    $resultDiv.prepend(statusCards);
                                }
                                if (data.fallback_used) {
                                    $resultDiv.prepend(
                                        '<div style="margin-bottom:8px;padding:8px;border:1px solid #f6ad55;background:#fffaf0;border-radius:4px;font-size:11px;color:#9c4221;">' +
                                        'Analise retornada em modo fallback (alta demanda temporaria da IA).' +
                                        '</div>'
                                    );
                                }
                            } else {
                                var raw = data.output != null ? data.output : (data.text != null ? data.text : (typeof res === 'string' ? res : JSON.stringify(res)));
                                var fallbackText = escapeHtml(typeof raw === 'object' ? JSON.stringify(raw) : raw);
                                var genericHtml = '';
                                if (data.success === true && !data.output) {
                                    genericHtml += '<div style="margin-bottom:8px;padding:8px;border:1px solid #f6ad55;background:#fffaf0;border-radius:4px;font-size:11px;color:#9c4221;">A API respondeu sucesso, mas sem campo output de analise. Verifique se a URL aponta para /api/kommo/widget/analyze e se o backend retornou o payload esperado.</div>';
                                }
                                genericHtml += '<div style="margin-top:10px; font-size: 13px; white-space: pre-wrap; word-break: break-word;">' + fallbackText + '</div>';
                                $resultDiv.html(genericHtml);
                                if (statusCards) {
                                    $resultDiv.prepend(statusCards);
                                }
                                if (data.fallback_used) {
                                    $resultDiv.prepend(
                                        '<div style="margin-bottom:8px;padding:8px;border:1px solid #f6ad55;background:#fffaf0;border-radius:4px;font-size:11px;color:#9c4221;">' +
                                        'Analise retornada em modo fallback (alta demanda temporaria da IA).' +
                                        '</div>'
                                    );
                                }
                            }
                        } catch (e) {
                            var safe = typeof res === 'string' ? res : JSON.stringify(res);
                            $resultDiv.html('<div style="margin-top:10px; font-size: 13px; white-space: pre-wrap; word-break: break-word;">' + escapeHtml(safe) + '</div>');
                        }
                    }

                    function runAnalyze(authHeaders, resolvedUserId) {
                        var analyzeHeaders = authHeaders || {};
                        analyzeHeaders['Idempotency-Key'] = idempotencyKey;

                        var payload = {
                            lead_id: leadId,
                            historico_bruto: historico_texto,
                            idempotency_key: idempotencyKey,
                            lead_name: leadName,
                            analysis_triggered_at: analysisTriggeredAt
                        };

                        if (resolvedUserId) {
                            payload.user_id = resolvedUserId;
                        } else if (userId) {
                            payload.user_id = userId;
                        }

                        if (!payload.user_id) {
                            $resultDiv.html('<b style="color:red;">Erro: nenhum user_id resolvido para persistencia. Configure user_id ou auth_bootstrap_url.</b>');
                            $btn.text('ANALISAR AGORA').prop('disabled', false).css('opacity', '1');
                            return;
                        }

                        if (workspaceId) {
                            payload.workspace_id = workspaceId;
                        }

                        $.ajax({
                            url: webhookUrl,
                            method: 'POST',
                            contentType: 'application/json',
                            headers: analyzeHeaders,
                            timeout: 45000,
                            data: JSON.stringify(payload),
                            success: renderResult,
                            error: function(xhr, status) {
                                if (status === 'timeout') {
                                    $resultDiv.html('<b style="color:orange;">A analise demorou alem do limite do widget. Tente novamente.</b>');
                                    return;
                                }

                                var msg = 'Erro ao chamar o Coach Pro API. Verifique URL, CORS e autenticacao.';
                                if (xhr && xhr.responseJSON && xhr.responseJSON.error) {
                                    msg += '<br><small>' + escapeHtml(xhr.responseJSON.error) + '</small>';
                                }
                                $resultDiv.html('<b style="color:red;">' + msg + '</b>');
                            },
                            complete: function() { $btn.text('REANALISAR').prop('disabled', false).css('opacity', '1'); }
                        });
                    }

                    if (authBootstrapUrl) {
                        var context = getKommoContext();
                        var bootstrapTimestamp = Date.now();
                        var bootstrapNonce = randomNonce();
                        var signatureBase = [
                            context.accountId || '',
                            context.userId || '',
                            integrationCode,
                            String(bootstrapTimestamp),
                            bootstrapNonce
                        ].join(':');

                        computeHmacSha256(widgetSecret, signatureBase, function(signature) {
                            var bootstrapPayload = {
                                kommo_account_id: context.accountId || '',
                                kommo_user_id: context.userId || '',
                                integration_code: integrationCode,
                                timestamp: bootstrapTimestamp,
                                nonce: bootstrapNonce
                            };
                            if (signature) {
                                bootstrapPayload.signature = signature;
                            }

                            $.ajax({
                                url: authBootstrapUrl,
                                method: 'POST',
                                contentType: 'application/json',
                                timeout: 15000,
                                data: JSON.stringify(bootstrapPayload),
                                success: function(authRes) {
                                    var authData = typeof authRes === 'string' ? JSON.parse(authRes) : authRes;
                                    if (!authData || !authData.access_token) {
                                        $resultDiv.html('<b style="color:red;">Falha no bootstrap de autenticacao: resposta sem access_token.</b>');
                                        $btn.text('ANALISAR AGORA').prop('disabled', false).css('opacity', '1');
                                        return;
                                    }

                                    var tokenType = authData.token_type ? String(authData.token_type) : 'Bearer';
                                    var authHeaders = {
                                        Authorization: tokenType + ' ' + String(authData.access_token)
                                    };

                                    runAnalyze(authHeaders, authData.user_id || userId);
                                },
                                error: function(xhr) {
                                    var authMsg = 'Erro no bootstrap de autenticacao do widget.';
                                    if (xhr && xhr.responseJSON && xhr.responseJSON.error) {
                                        authMsg += '<br><small>' + escapeHtml(xhr.responseJSON.error) + '</small>';
                                    }
                                    $resultDiv.html('<b style="color:red;">' + authMsg + '</b>');
                                    $btn.text('ANALISAR AGORA').prop('disabled', false).css('opacity', '1');
                                }
                            });
                        });
                    } else {
                        runAnalyze(headers, userId);
                    }
                });
                return true;
            },
            settings: function() { return true; },
            onSave: function() { return true; },
            destroy: function() {
                $(document).off('click' + EVT_NS, '#wt-btn-analyze');
                return true;
            }
        };
        return this;
    };
    return CustomWidget;
});
