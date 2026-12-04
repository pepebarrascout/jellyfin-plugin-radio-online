/**
 * Radio Online - configuration page controller.
 *
 * Jellyfin web >= 10.9 (and 12.x) no longer executes inline <script> blocks
 * inside plugin configuration pages: viewContainer.js only evaluates scripts
 * when jQuery's global (window.$) exists, which was removed from the client.
 * The supported mechanism is a `data-controller="__plugin/<name>.js"` attribute
 * on the page root; the web client dynamic-imports this ES module from the
 * server (GET /web/ConfigurationPage?name=<name>.js) and instantiates the
 * default export with `new ControllerFactory(view, params)`.
 *
 * Available globals in Jellyfin 12 web: window.ApiClient (jellyfin-apiclient).
 * Removed globals that must NOT be used here: window.$, window.Dashboard,
 * ApiClient.getPlugins(). We use ApiClient.getJSON(ApiClient.getUrl('Plugins'))
 * instead, and local toast/busy helpers instead of Dashboard.*.
 */
export default function (view) {
    'use strict';

    // Plugin ID is resolved dynamically from the installed plugins list, so this
    // page keeps working even if the plugin GUID changes in the future.
    // Fallback: the current static GUID (v0.0.0.53+).
    var PLUGIN_ID_FALLBACK = 'd6a5ecc8-0481-4ca4-b03a-1fb8595ef8e6';
    var PLUGIN_NAME = 'Radio Online';
    var resolvedPluginId = null;

    var cfg = {};
    var playlists = [];
    var configLoaded = false;
    var playlistsLoaded = false;

    var dayKeys = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    var dayLabels = { Monday: 'L', Tuesday: 'M', Wednesday: 'X', Thursday: 'J', Friday: 'V', Saturday: 'S', Sunday: 'D' };
    var dayFullNames = { Monday: 'Lun', Tuesday: 'Mar', Wednesday: 'Mie', Thursday: 'Jue', Friday: 'Vie', Saturday: 'Sab', Sunday: 'Dom' };
    var csharpDayMap = { Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6, Sunday: 0 };

    // ------------------------------------------------------------------
    // DOM helpers (queries are scoped to the plugin view element)
    // ------------------------------------------------------------------
    function q(id) {
        return view.querySelector('#' + id);
    }

    function esc(t) {
        var d = document.createElement('div');
        d.textContent = t;
        return d.innerHTML;
    }

    // ------------------------------------------------------------------
    // Toast / busy helpers (replacements for the removed Dashboard global)
    // ------------------------------------------------------------------
    function toast(msg, isError) {
        var t = document.getElementById('roToast');
        if (!t) {
            t = document.createElement('div');
            t.id = 'roToast';
            t.className = 'ro-toast';
            document.body.appendChild(t);
        }
        t.textContent = msg;
        if (isError) {
            t.classList.add('ro-toast-error');
        } else {
            t.classList.remove('ro-toast-error');
        }
        t.classList.add('ro-toast-show');
        clearTimeout(toast._timer);
        toast._timer = setTimeout(function () {
            t.classList.remove('ro-toast-show');
        }, 3000);
    }

    function busy(on) {
        var b = document.getElementById('roBusy');
        if (!b) {
            b = document.createElement('div');
            b.id = 'roBusy';
            b.className = 'ro-busy';
            b.innerHTML = '<div class="ro-busy-ring"></div>';
            document.body.appendChild(b);
        }
        if (on) {
            b.classList.add('ro-busy-show');
        } else {
            b.classList.remove('ro-busy-show');
        }
    }

    // ------------------------------------------------------------------
    // Config value helpers (accept PascalCase and camelCase JSON keys)
    // ------------------------------------------------------------------
    function gv(k) {
        if (cfg[k] !== undefined) {
            return cfg[k];
        }
        var c = k.charAt(0).toLowerCase() + k.slice(1);
        return cfg[c] !== undefined ? cfg[c] : undefined;
    }

    function sv(k, v) {
        cfg[k] = v;
        cfg[k.charAt(0).toLowerCase() + k.slice(1)] = v;
    }

    // The web client exposes the legacy ApiClient as a window global
    // (ServerConnections sets window.ApiClient after connecting to the server).
    function client() {
        return window.ApiClient || null;
    }

    function rejectNoClient() {
        return Promise.reject(new Error('[RadioOnline] ApiClient global is not available'));
    }

    function apiGet(path) {
        var c = client();
        if (!c) {
            return rejectNoClient();
        }
        return c.ajax({ type: 'GET', url: c.getUrl(path), dataType: 'json' });
    }

    // ------------------------------------------------------------------
    // Plugin ID resolution (ApiClient.getPlugins was removed; use /Plugins)
    // ------------------------------------------------------------------
    function resolvePluginId() {
        if (resolvedPluginId) {
            return Promise.resolve(resolvedPluginId);
        }
        return apiGet('Plugins').then(function (plugins) {
            var list = plugins || [];
            for (var i = 0; i < list.length; i++) {
                var nm = list[i].Name || list[i].name || '';
                if (nm === PLUGIN_NAME) {
                    var pid = list[i].Id || list[i].id;
                    if (pid) {
                        resolvedPluginId = pid;
                        return resolvedPluginId;
                    }
                }
            }
            resolvedPluginId = PLUGIN_ID_FALLBACK;
            return resolvedPluginId;
        }).catch(function (e) {
            console.error('[RadioOnline] Could not list plugins, using fallback id', e);
            resolvedPluginId = PLUGIN_ID_FALLBACK;
            return resolvedPluginId;
        });
    }

    // ------------------------------------------------------------------
    // Time helpers
    // ------------------------------------------------------------------
    function hourOpts(sel) {
        var html = '';
        for (var h = 0; h < 24; h++) {
            var v = (h < 10 ? '0' : '') + h;
            html += '<option value="' + v + '"' + (String(sel) === String(v) ? ' selected' : '') + '>' + v + '</option>';
        }
        return html;
    }

    function minOpts(sel) {
        var html = '';
        for (var m = 0; m < 60; m += 1) {
            var v = (m < 10 ? '0' : '') + m;
            html += '<option value="' + v + '"' + (String(sel) === String(v) ? ' selected' : '') + '>' + v + '</option>';
        }
        return html;
    }

    function parseTimeToHM(timeStr) {
        if (!timeStr) {
            return { h: '00', m: '00' };
        }
        var parts = timeStr.split(':');
        return { h: parts[0] || '00', m: parts[1] || '00' };
    }

    function getPlaylistName(plId) {
        for (var p = 0; p < playlists.length; p++) {
            if (playlists[p].id === plId) {
                return playlists[p].name;
            }
        }
        return '-- Sin playlist --';
    }

    function getEntries() {
        return gv('ScheduleEntries') || [];
    }

    function setEntries(e) {
        sv('ScheduleEntries', e);
    }

    // ------------------------------------------------------------------
    // Tabs
    // ------------------------------------------------------------------
    function switchTab(id) {
        var nav = view.querySelectorAll('#roTabNav a[data-tab]');
        for (var i = 0; i < nav.length; i++) {
            if (nav[i].getAttribute('data-tab') === id) {
                nav[i].classList.add('ui-btn-active');
            } else {
                nav[i].classList.remove('ui-btn-active');
            }
        }
        var tabs = view.querySelectorAll('.ro-tab-content');
        for (var j = 0; j < tabs.length; j++) {
            if (tabs[j].getAttribute('data-tab-content') === id) {
                tabs[j].style.display = '';
            } else {
                tabs[j].style.display = 'none';
            }
        }
        if (id === 'status') {
            loadStatus();
        }
        if (id === 'schedule') {
            loadPlaylists();
        }
    }

    // ------------------------------------------------------------------
    // Config load/save
    // ------------------------------------------------------------------
    function loadConfig() {
        busy(true);
        resolvePluginId().then(function (pluginId) {
            var c = client();
            return c ? c.getPluginConfiguration(pluginId) : rejectNoClient();
        }).then(function (c) {
            cfg = c || {};
            configLoaded = true;
            fillForm();
            tryRenderSchedule();
            busy(false);
            loadPlaylists();
        }).catch(function (e) {
            console.error('[RadioOnline] Config load error', e);
            configLoaded = true;
            playlistsLoaded = true;
            tryRenderSchedule();
            busy(false);
            toast('No se pudo cargar la configuracion del plugin.', true);
        });
    }

    function fillForm() {
        var s = function (id, val) {
            var el = q(id);
            if (el) {
                el.value = val;
            }
        };
        s('roLiquidHost', gv('LiquidsoapHost') || 'localhost');
        s('roLiquidPort', gv('LiquidsoapPort') || 8080);
        s('roMediaPath', gv('JellyfinMediaPath') || '/media');
        s('roMusicPath', gv('LiquidsoapMusicPath') || '/music');
        s('roUserId', gv('JellyfinUserId') || '');
        var ee = q('roEnabled');
        if (ee) {
            ee.checked = !!gv('IsEnabled');
        }
        var rp = q('roReportPlayback');
        if (rp) {
            rp.checked = !!gv('EnablePlaybackReporting');
        }
    }

    function readForm() {
        var g = function (id) {
            var el = q(id);
            return el ? el.value.trim() : '';
        };
        sv('LiquidsoapHost', g('roLiquidHost') || 'localhost');
        sv('LiquidsoapPort', parseInt(q('roLiquidPort') ? q('roLiquidPort').value : '8080', 10) || 8080);
        sv('JellyfinMediaPath', g('roMediaPath') || '/media');
        sv('LiquidsoapMusicPath', g('roMusicPath') || '/music');
        sv('IsEnabled', q('roEnabled') ? q('roEnabled').checked : false);
        sv('EnablePlaybackReporting', q('roReportPlayback') ? q('roReportPlayback').checked : true);
        sv('JellyfinUserId', q('roUserId') ? q('roUserId').value : '');
    }

    function saveConfig() {
        readForm();
        busy(true);
        resolvePluginId().then(function (pluginId) {
            var c = client();
            return c ? c.updatePluginConfiguration(pluginId, cfg) : rejectNoClient();
        }).then(function () {
            busy(false);
            toast('Configuracion guardada correctamente.');
            playlistsLoaded = false;
            loadPlaylists();
        }).catch(function (e) {
            console.error('[RadioOnline] Save error', e);
            busy(false);
            toast('No se pudo guardar la configuracion.', true);
        });
    }

    // ------------------------------------------------------------------
    // Status
    // ------------------------------------------------------------------
    function loadStatus() {
        busy(true);
        resolvePluginId().then(function (pluginId) {
            var c = client();
            return c ? c.getPluginConfiguration(pluginId) : rejectNoClient();
        }).then(function (c) {
            var st = c || {};
            var isEnabled = st.IsEnabled || st.isEnabled || false;
            var schedCount = (st.ScheduleEntries || st.scheduleEntries || []).length;
            var lsHost = st.LiquidsoapHost || st.liquidsoapHost || 'localhost';
            var lsPort = st.LiquidsoapPort || st.liquidsoapPort || 8080;

            var ep = q('roStPlugin');
            if (ep) {
                ep.innerHTML = isEnabled ? '<span style="color:#52b54b;">Activado</span>' : '<span style="color:#888;">Desactivado</span>';
            }
            var el = q('roStLiquidsoap');
            if (el) {
                el.textContent = lsHost + ':' + lsPort;
                el.style.color = '#52b54b';
            }
            var ec = q('roStCount');
            if (ec) {
                ec.textContent = schedCount;
            }

            apiGet('Plugins/RadioOnline/Status').then(function (apiSt) {
                var es = q('roStStream');
                if (es) {
                    es.innerHTML = (apiSt && apiSt.isStreaming) ? '<span style="color:#00a4dc;">En Vivo</span>' : '<span style="color:#888;">Inactivo</span>';
                }
                var et = q('roStTelnet');
                if (et) {
                    et.innerHTML = (apiSt && apiSt.liquidsoapConnected) ? '<span style="color:#52b54b;">Conectado</span>' : '<span style="color:#ff6b6b;">Desconectado</span>';
                }
                busy(false);
            }).catch(function () {
                var es = q('roStStream');
                if (es) {
                    es.innerHTML = '<span style="color:#888;">Inactivo</span>';
                }
                var et = q('roStTelnet');
                if (et) {
                    et.innerHTML = '<span style="color:#ff6b6b;">Desconectado</span>';
                }
                busy(false);
            });
        }).catch(function (e) {
            console.error('[RadioOnline] Status config error', e);
            busy(false);
        });
    }

    // ------------------------------------------------------------------
    // Users
    // ------------------------------------------------------------------
    function loadUsers() {
        var c = client();
        if (!c) {
            return;
        }
        c.getUsers().then(function (users) {
            var sel = q('roUserId');
            if (!sel) {
                return;
            }
            while (sel.options.length > 1) {
                sel.remove(1);
            }
            for (var i = 0; i < users.length; i++) {
                var o = document.createElement('option');
                o.value = users[i].Id;
                o.textContent = users[i].Name;
                sel.appendChild(o);
            }
            var uid = gv('JellyfinUserId') || '';
            if (uid) {
                sel.value = uid;
            }
        }).catch(function (e) {
            console.error('[RadioOnline] Users load error', e);
        });
    }

    // ------------------------------------------------------------------
    // Playlists
    // ------------------------------------------------------------------
    function loadPlaylists() {
        if (playlistsLoaded) {
            tryRenderSchedule();
            return;
        }
        var userId = gv('JellyfinUserId') || '';
        if (!userId) {
            playlistsLoaded = true;
            playlists = [];
            renderSchedule();
            return;
        }
        apiGet('Plugins/RadioOnline/Playlists').then(function (d) {
            playlists = d || [];
            playlistsLoaded = true;
            renderSchedule();
        }).catch(function (e) {
            console.error('[RadioOnline] Playlists load error', e);
            playlistsLoaded = true;
            playlists = [];
            renderSchedule();
        });
    }

    function tryRenderSchedule() {
        if (configLoaded && playlistsLoaded) {
            renderSchedule();
        }
    }

    // ------------------------------------------------------------------
    // Schedule: day helpers
    // ------------------------------------------------------------------
    // Get day booleans from an entry (new format or backward-compatible from old DayOfWeek)
    function getDaysFromEntry(en) {
        var days = {};
        for (var i = 0; i < dayKeys.length; i++) {
            days[dayKeys[i]] = false;
        }
        var hasAny = false;
        for (var j = 0; j < dayKeys.length; j++) {
            var dk = dayKeys[j];
            var val = en[dk] || en[dk.charAt(0).toLowerCase() + dk.slice(1)];
            if (val) {
                days[dk] = true;
                hasAny = true;
            }
        }
        if (!hasAny) {
            // Backward compat: convert old DayOfWeek
            var dw = en.DayOfWeek !== undefined ? en.DayOfWeek : (en.dayOfWeek !== undefined ? en.dayOfWeek : 1);
            if (typeof dw === 'string') {
                dw = csharpDayMap[dw] !== undefined ? csharpDayMap[dw] : parseInt(dw, 10);
            }
            if (dw === 0) {
                dw = 'Sunday';
            } else if (dw === 1) {
                dw = 'Monday';
            } else if (dw === 2) {
                dw = 'Tuesday';
            } else if (dw === 3) {
                dw = 'Wednesday';
            } else if (dw === 4) {
                dw = 'Thursday';
            } else if (dw === 5) {
                dw = 'Friday';
            } else if (dw === 6) {
                dw = 'Saturday';
            } else if (dw === 7) {
                dw = 'Sunday';
            }
            if (typeof dw === 'string' && days.hasOwnProperty(dw)) {
                days[dw] = true;
            }
        }
        return days;
    }

    function daysToString(days) {
        var parts = [];
        for (var i = 0; i < dayKeys.length; i++) {
            if (days[dayKeys[i]]) {
                parts.push(dayFullNames[dayKeys[i]]);
            }
        }
        return parts.join(', ') || 'Sin dia';
    }

    function daysToBadges(days) {
        var html = '<span class="ro-days">';
        for (var i = 0; i < dayKeys.length; i++) {
            var on = days[dayKeys[i]];
            html += '<span class="ro-day' + (on ? ' on' : '') + '">' + dayLabels[dayKeys[i]] + '</span>';
        }
        html += '</span>';
        return html;
    }

    // ------------------------------------------------------------------
    // Schedule rendering
    // ------------------------------------------------------------------
    function renderSchedule() {
        var entries = getEntries();
        var list = q('roSchedList');
        var empty = q('roEmptySched');
        if (!list) {
            return;
        }
        list.innerHTML = '';

        if (!entries || entries.length === 0) {
            list.style.display = 'none';
            if (empty) {
                empty.style.display = '';
            }
            return;
        }
        list.style.display = '';
        if (empty) {
            empty.style.display = 'none';
        }

        // Sort by start time
        var sorted = [];
        for (var i = 0; i < entries.length; i++) {
            sorted.push({ e: entries[i], i: i });
        }
        sorted.sort(function (a, b) {
            var stA = a.e.StartTime || a.e.startTime || '';
            var stB = b.e.StartTime || b.e.startTime || '';
            return stA.localeCompare(stB);
        });

        for (var s = 0; s < sorted.length; s++) {
            var en = sorted[s].e;
            var idx = sorted[s].i;
            list.appendChild(buildScheduleItem(en, idx));
        }
    }

    // Build display-only schedule entry
    function buildScheduleItem(en, idx) {
        var stHM = parseTimeToHM(en.StartTime || en.startTime || '');
        var etHM = parseTimeToHM(en.EndTime || en.endTime || '');
        var pl = en.PlaylistId || en.playlistId || '';
        var nm = en.DisplayName || en.displayName || '';
        var shuff = en.ShufflePlayback || en.shufflePlayback || false;
        var paused = en.IsPaused || en.isPaused || false;
        var days = getDaysFromEntry(en);
        var plName = getPlaylistName(pl);

        var title = nm || (daysToString(days) + ' ' + stHM.h + ':' + stHM.m + ' - ' + etHM.h + ':' + etHM.m);
        var secondary = stHM.h + ':' + stHM.m + ' - ' + etHM.h + ':' + etHM.m;
        if (pl) {
            secondary += ' | ' + plName;
        }
        if (shuff) {
            secondary += ' | Aleatorio';
        }
        if (paused) {
            secondary += ' | Pausado';
        }

        var div = document.createElement('div');
        div.className = 'listItem' + (paused ? ' ro-paused' : '');
        div.setAttribute('data-i', idx);

        var body = document.createElement('div');
        body.className = 'listItemBody two-line';
        body.innerHTML =
            '<div class="listItemBodyText">' + esc(title) + (paused ? ' <span class="ro-paused-label">(Pausado)</span>' : '') + '</div>' +
            '<div class="listItemBodyText secondary">' + daysToBadges(days) + esc(secondary) + '</div>';
        div.appendChild(body);

        // Pause button
        var btnPause = document.createElement('button');
        btnPause.type = 'button';
        btnPause.className = 'ro-btn-icon';
        btnPause.title = paused ? 'Reanudar' : 'Pausar';
        btnPause.setAttribute('data-i', idx);
        btnPause.setAttribute('data-act', 'pause');
        btnPause.innerHTML = '<span class="material-icons" aria-hidden="true">' + (paused ? 'play_circle_outline' : 'pause_circle_outline') + '</span>';
        div.appendChild(btnPause);

        // Edit button
        var btnEdit = document.createElement('button');
        btnEdit.type = 'button';
        btnEdit.className = 'ro-btn-icon';
        btnEdit.title = 'Editar';
        btnEdit.setAttribute('data-i', idx);
        btnEdit.setAttribute('data-act', 'edit');
        btnEdit.innerHTML = '<span class="material-icons" aria-hidden="true">edit</span>';
        div.appendChild(btnEdit);

        // Delete button
        var btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'ro-btn-icon btn-delete';
        btnDel.title = 'Eliminar';
        btnDel.setAttribute('data-i', idx);
        btnDel.setAttribute('data-act', 'del');
        btnDel.innerHTML = '<span class="material-icons" aria-hidden="true">delete</span>';
        div.appendChild(btnDel);

        return div;
    }

    // Build inline edit form
    function renderInlineEdit(idx) {
        var entries = getEntries();
        var en = (idx >= 0 && idx < entries.length) ? entries[idx] : null;

        var stHM = en ? parseTimeToHM(en.StartTime || en.startTime || '') : { h: '08', m: '00' };
        var etHM = en ? parseTimeToHM(en.EndTime || en.endTime || '') : { h: '12', m: '00' };
        var pl = en ? (en.PlaylistId || en.playlistId || '') : '';
        var nm = en ? (en.DisplayName || en.displayName || '') : '';
        var shuff = en ? !!(en.ShufflePlayback || en.shufflePlayback) : false;
        var days = en ? getDaysFromEntry(en) : { Monday: false, Tuesday: false, Wednesday: false, Thursday: false, Friday: false, Saturday: false, Sunday: false };
        var eid = en ? (en.Id || en.id || '') : '';

        var div = document.createElement('div');
        div.className = 'listItem';
        div.setAttribute('data-editing', 'true');
        div.setAttribute('data-idx', idx);

        var form = document.createElement('div');
        form.className = 'listItemBody ro-edit-form';
        form.style.flex = '1';

        // Row 1: Day checkboxes
        var row1 = document.createElement('div');
        row1.className = 'ro-edit-row';
        for (var i = 0; i < dayKeys.length; i++) {
            var lbl = document.createElement('label');
            var chk = document.createElement('input');
            chk.type = 'checkbox';
            chk.setAttribute('data-day', dayKeys[i]);
            if (days[dayKeys[i]]) {
                chk.checked = true;
            }
            lbl.appendChild(chk);
            lbl.appendChild(document.createTextNode(' ' + dayFullNames[dayKeys[i]]));
            row1.appendChild(lbl);
        }
        form.appendChild(row1);

        // Row 2: Name input
        var row2 = document.createElement('div');
        var inpName = document.createElement('input');
        inpName.type = 'text';
        inpName.className = 'ro-native-input';
        inpName.setAttribute('data-field', 'name');
        inpName.value = nm;
        inpName.placeholder = 'Nombre del programa (opcional)';
        row2.appendChild(inpName);
        form.appendChild(row2);

        // Row 3: Time selectors
        var row3 = document.createElement('div');
        row3.className = 'ro-edit-row';

        var lblDe = document.createElement('span');
        lblDe.textContent = 'De:';
        lblDe.style.fontWeight = 'bold';
        lblDe.style.fontSize = '90%';
        row3.appendChild(lblDe);

        var selSH = document.createElement('select');
        selSH.className = 'ro-native-select';
        selSH.setAttribute('data-field', 'startH');
        selSH.innerHTML = hourOpts(stHM.h);
        row3.appendChild(selSH);

        var colon1 = document.createElement('span');
        colon1.textContent = ':';
        colon1.style.fontWeight = 'bold';
        row3.appendChild(colon1);

        var selSM = document.createElement('select');
        selSM.className = 'ro-native-select';
        selSM.setAttribute('data-field', 'startM');
        selSM.innerHTML = minOpts(stHM.m);
        row3.appendChild(selSM);

        var lblA = document.createElement('span');
        lblA.textContent = 'a';
        lblA.style.fontWeight = 'bold';
        lblA.style.fontSize = '90%';
        lblA.style.marginLeft = '0.3em';
        row3.appendChild(lblA);

        var selEH = document.createElement('select');
        selEH.className = 'ro-native-select';
        selEH.setAttribute('data-field', 'endH');
        selEH.innerHTML = hourOpts(etHM.h);
        row3.appendChild(selEH);

        var colon2 = document.createElement('span');
        colon2.textContent = ':';
        colon2.style.fontWeight = 'bold';
        row3.appendChild(colon2);

        var selEM = document.createElement('select');
        selEM.className = 'ro-native-select';
        selEM.setAttribute('data-field', 'endM');
        selEM.innerHTML = minOpts(etHM.m);
        row3.appendChild(selEM);

        form.appendChild(row3);

        // Row 4: Playlist + Shuffle
        var row4 = document.createElement('div');
        row4.className = 'ro-edit-row';

        var selPL = document.createElement('select');
        selPL.className = 'ro-native-select';
        selPL.setAttribute('data-field', 'playlist');
        selPL.style.flex = '1';
        selPL.style.minWidth = '180px';
        var plOpts = '<option value="">-- Seleccionar playlist --</option>';
        for (var p = 0; p < playlists.length; p++) {
            plOpts += '<option value="' + playlists[p].id + '"' + (playlists[p].id === pl ? ' selected' : '') + '>' + esc(playlists[p].name) + '</option>';
        }
        selPL.innerHTML = plOpts;
        row4.appendChild(selPL);

        var lblShuff = document.createElement('label');
        var chkShuff = document.createElement('input');
        chkShuff.type = 'checkbox';
        chkShuff.setAttribute('data-field', 'shuffle');
        if (shuff) {
            chkShuff.checked = true;
        }
        lblShuff.appendChild(chkShuff);
        lblShuff.appendChild(document.createTextNode(' Aleatorio'));
        row4.appendChild(lblShuff);

        form.appendChild(row4);

        div.appendChild(form);

        // Save button
        var btnSave = document.createElement('button');
        btnSave.type = 'button';
        btnSave.className = 'ro-btn-icon btn-save';
        btnSave.title = 'Guardar';
        btnSave.setAttribute('data-act', 'save-edit');
        btnSave.innerHTML = '<span class="material-icons" aria-hidden="true">check_circle</span>';
        div.appendChild(btnSave);

        // Cancel button
        var btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.className = 'ro-btn-icon';
        btnCancel.title = 'Cancelar';
        btnCancel.setAttribute('data-act', 'cancel-edit');
        btnCancel.innerHTML = '<span class="material-icons" aria-hidden="true">cancel</span>';
        div.appendChild(btnCancel);

        return div;
    }

    function saveInlineEdit(div) {
        var entries = getEntries();
        var idx = parseInt(div.getAttribute('data-idx'), 10);

        // Collect day checkboxes
        var days = {};
        var dayChecks = div.querySelectorAll('[data-day]');
        var hasDay = false;
        for (var d = 0; d < dayChecks.length; d++) {
            var key = dayChecks[d].getAttribute('data-day');
            var val = dayChecks[d].checked;
            days[key] = val;
            if (val) {
                hasDay = true;
            }
        }

        var stH = div.querySelector('[data-field="startH"]').value;
        var stM = div.querySelector('[data-field="startM"]').value;
        var etH = div.querySelector('[data-field="endH"]').value;
        var etM = div.querySelector('[data-field="endM"]').value;
        var st = stH + ':' + stM;
        var et = etH + ':' + etM;
        var pl = (div.querySelector('[data-field="playlist"]').value || '').trim();
        var shuffle = div.querySelector('[data-field="shuffle"]').checked;
        var nm = (div.querySelector('[data-field="name"]').value || '').trim();

        if (!hasDay) {
            toast('Selecciona al menos un dia.', true);
            return false;
        }
        if (st >= et) {
            toast('La hora de fin debe ser despues de la hora de inicio.', true);
            return false;
        }
        if (!pl) {
            toast('Debes seleccionar una playlist.', true);
            return false;
        }

        // Build display name
        var dayStr = daysToString(days);
        var name = nm || (dayStr + ' ' + st + '-' + et);

        // Generate Id if missing
        var id = idx >= 0 && idx < entries.length ? (entries[idx].Id || entries[idx].id || '') : '';

        var entryObj = {
            Monday: days.Monday || false,
            Tuesday: days.Tuesday || false,
            Wednesday: days.Wednesday || false,
            Thursday: days.Thursday || false,
            Friday: days.Friday || false,
            Saturday: days.Saturday || false,
            Sunday: days.Sunday || false,
            StartTime: st,
            startTime: st,
            EndTime: et,
            endTime: et,
            PlaylistId: pl,
            playlistId: pl,
            DisplayName: name,
            displayName: name,
            ShufflePlayback: shuffle,
            shufflePlayback: shuffle,
            IsEnabled: true,
            isEnabled: true,
            IsPaused: false,
            isPaused: false
        };

        if (!id) {
            // Generate new GUID (v4 random)
            entryObj.Id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
                var r = Math.random() * 16 | 0;
                return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
            });
            entryObj.id = entryObj.Id;
        } else {
            entryObj.Id = id;
            entryObj.id = id;
            // Preserve pause state
            var paused = entries[idx].IsPaused || entries[idx].isPaused || false;
            entryObj.IsPaused = paused;
            entryObj.isPaused = paused;
        }

        if (idx >= 0 && idx < entries.length) {
            entries[idx] = entryObj;
        } else {
            entries.push(entryObj);
        }

        setEntries(entries);
        renderSchedule();
        return true;
    }

    // ------------------------------------------------------------------
    // Schedule list click handler (delegated)
    // ------------------------------------------------------------------
    function schedListClick(e) {
        var btn = e.target.closest('[data-act]');
        if (!btn) {
            return;
        }

        var act = btn.getAttribute('data-act');
        var list = q('roSchedList');
        if (!list) {
            return;
        }

        if (act === 'del') {
            var item = btn.closest('[data-i]');
            if (!item) {
                return;
            }
            var idx = parseInt(item.getAttribute('data-i'), 10);
            if (isNaN(idx)) {
                return;
            }
            var entries = getEntries();
            entries.splice(idx, 1);
            setEntries(entries);
            renderSchedule();
        } else if (act === 'pause') {
            var itemPause = btn.closest('[data-i]');
            if (!itemPause) {
                return;
            }
            var idxP = parseInt(itemPause.getAttribute('data-i'), 10);
            if (isNaN(idxP)) {
                return;
            }
            var entriesP = getEntries();
            if (idxP < 0 || idxP >= entriesP.length) {
                return;
            }
            var curPaused = !!(entriesP[idxP].IsPaused || entriesP[idxP].isPaused);
            entriesP[idxP].IsPaused = !curPaused;
            entriesP[idxP].isPaused = !curPaused;
            setEntries(entriesP);
            renderSchedule();
        } else if (act === 'edit') {
            var itemEdit = btn.closest('[data-i]');
            if (!itemEdit) {
                return;
            }
            var idxEdit = parseInt(itemEdit.getAttribute('data-i'), 10);
            var editDiv = renderInlineEdit(idxEdit);
            itemEdit.replaceWith(editDiv);
        } else if (act === 'save-edit') {
            var editItem = btn.closest('[data-editing]');
            if (!editItem) {
                return;
            }
            saveInlineEdit(editItem);
        } else if (act === 'cancel-edit') {
            var cancelItem = btn.closest('[data-editing]');
            if (!cancelItem) {
                return;
            }
            var cancelIdx = parseInt(cancelItem.getAttribute('data-idx'), 10);
            var entries2 = getEntries();
            var en2 = (cancelIdx >= 0 && cancelIdx < entries2.length) ? entries2[cancelIdx] : null;
            var newDiv = buildScheduleItem(en2, cancelIdx);
            cancelItem.replaceWith(newDiv);
        }
    }

    // ------------------------------------------------------------------
    // Add new entry
    // ------------------------------------------------------------------
    function addNewEntry() {
        var editDiv = renderInlineEdit(-1);
        var list = q('roSchedList');
        if (!list) {
            return;
        }
        list.appendChild(editDiv);
        editDiv.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    // ------------------------------------------------------------------
    // Event wiring (bound once per view instance; the constructor is called
    // with `new` exactly once per loaded view, viewshow may fire several times)
    // ------------------------------------------------------------------
    function bindEvents() {
        // Tab navigation: preventDefault() is essential, otherwise the client's
        // React router treats the "#" anchor as an unknown route and redirects
        // to the Jellyfin home page.
        var nav = view.querySelectorAll('#roTabNav a[data-tab]');
        for (var i = 0; i < nav.length; i++) {
            nav[i].addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                switchTab(this.getAttribute('data-tab'));
            });
        }

        var bs = q('roBtnSave');
        if (bs) {
            bs.addEventListener('click', saveConfig);
        }
        var bss = q('roBtnSaveSched');
        if (bss) {
            bss.addEventListener('click', saveConfig);
        }
        var ba = q('roBtnAddSched');
        if (ba) {
            ba.addEventListener('click', addNewEntry);
        }

        var ts = q('roTabStatus');
        if (ts) {
            ts.addEventListener('click', function (e) {
                if (e.target.closest('#roBtnRefresh')) {
                    e.preventDefault();
                    loadStatus();
                }
            });
        }

        var sl = q('roSchedList');
        if (sl) {
            sl.addEventListener('click', schedListClick);
        }
    }

    function onViewShow() {
        // Fresh data on every visit to the page
        cfg = {};
        playlists = [];
        configLoaded = false;
        playlistsLoaded = false;
        loadConfig();
        loadUsers();
    }

    bindEvents();
    switchTab('config');

    view.addEventListener('viewshow', onViewShow);
}
