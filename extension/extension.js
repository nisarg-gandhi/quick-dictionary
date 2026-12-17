import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const BUTTONS = Clutter.ModifierType.BUTTON1_MASK | Clutter.ModifierType.BUTTON2_MASK |
    Clutter.ModifierType.BUTTON3_MASK;
const KEYS = Clutter.ModifierType.SHIFT_MASK | Clutter.ModifierType.CONTROL_MASK |
    Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.SUPER_MASK | Clutter.ModifierType.MOD4_MASK;
const SETTLE_MS = 200;  // lets a triple-click replace the word before we react
const TICK_MS = 15;  // shorter than the quickest click
const GAP = 18;
const BURST_MS = 50;         // announcements this close together come from one click
const DOUBLE_CLICK_MS = 700;
const WORD = /^[\p{L}\p{M}]+(?:['’\-][\p{L}\p{M}]+)*$/u;

const pointer = () => {
    const [point, mods] = global.backend.get_cursor_tracker().get_pointer();
    return {x: point.x, y: point.y, mods};
};

function label(text, styleClass) {
    const l = new St.Label({text, style_class: styleClass, x_expand: true});
    l.clutter_text.line_wrap = true;
    l.clutter_text.ellipsize = 0;
    return l;
}

const ipaText = ipa => ipa.map(([region, t]) => region ? `${region} ${t}` : t).join('   ');

/** The floating card. It never takes keyboard focus, so typing carries on in the app. */
class Card {
    constructor() {
        this._tick = 0;
        this.actor = null;
    }

    show(query, entry, at) {
        this.close();
        const dark = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'})
            .get_string('color-scheme') === 'prefer-dark';
        this.actor = new St.BoxLayout({
            style_class: `quick-dictionary ${dark ? 'qd-dark' : 'qd-light'}`,
            orientation: Clutter.Orientation.VERTICAL,
            reactive: true,
        });
        // Also covers the shell destroying the card itself, e.g. on log out.
        this.actor.connect('destroy', () => {
            if (this._tick)
                GLib.source_remove(this._tick);
            this._tick = 0;
            this.actor = this._scroll = null;
        });
        this._scroll = null;
        this._fill(query, entry);
        Main.layoutManager.addTopChrome(this.actor);
        this._place(at);
        this.actor.opacity = 0;
        this.actor.ease({opacity: 255, duration: 120, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        this._watch();
    }

    _fill(query, entry) {
        const head = new St.BoxLayout({style_class: 'qd-head'});
        const names = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        const word = entry?.word ?? query;
        names.add_child(label(word, 'qd-word'));
        if (entry?.ipa.length)
            names.add_child(label(ipaText(entry.ipa), 'qd-ipa'));
        head.add_child(names);
        const speak = new St.Button({
            style_class: 'qd-speak',
            accessible_name: `Pronounce ${word}`,
            y_align: Clutter.ActorAlign.START,
            child: new St.Icon({icon_name: 'audio-volume-high-symbolic', icon_size: 16}),
        });
        speak.connect('clicked', () => {
            try {
                Gio.Subprocess.new(['spd-say', '-C'], Gio.SubprocessFlags.STDERR_SILENCE)
                    .wait_async(null, () => Gio.Subprocess.new(
                        ['spd-say', '-l', 'en-US', '-r', '-15', '--', word], Gio.SubprocessFlags.STDERR_SILENCE));
            } catch (e) {
                Main.notifyError('Quick Dictionary', `Could not speak the word: ${e.message}`);
            }
        });
        head.add_child(speak);
        this.actor.add_child(head);

        if (!entry) {
            this.actor.add_child(label('No definition found.', 'qd-none'));
            return;
        }
        const list = new St.BoxLayout({
            style_class: 'qd-list', orientation: Clutter.Orientation.VERTICAL, x_expand: true,
        });
        for (const g of entry.groups) {
            const extra = [];
            if (g.word !== entry.word)
                extra.push(g.word);
            if (g.ipa.length && ipaText(g.ipa) !== ipaText(entry.ipa))
                extra.push(ipaText(g.ipa));
            const title = new St.BoxLayout({style_class: 'qd-pos-row'});
            title.add_child(new St.Label({text: g.pos, style_class: 'qd-pos'}));
            if (extra.length) {
                title.add_child(new St.Label({
                    text: extra.join('  '), style_class: 'qd-extra', y_align: Clutter.ActorAlign.CENTER,
                }));
            }
            list.add_child(title);
            g.senses.slice(0, 8).forEach((s, i) => {
                const row = new St.BoxLayout({style_class: 'qd-sense'});
                row.add_child(new St.Label({text: `${i + 1}`, style_class: 'qd-num'}));
                const body = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
                const def = label('', 'qd-def');
                const esc = t => GLib.markup_escape_text(t, -1);
                def.clutter_text.set_markup(
                    (s.t.length ? `<i>${esc(s.t.join(', '))}</i>  ` : '') + esc(s.d));
                body.add_child(def);
                if (s.e)
                    body.add_child(label(`“${s.e}”`, 'qd-example'));
                row.add_child(body);
                list.add_child(row);
            });
        }
        this._scroll = new St.ScrollView({
            style_class: 'qd-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            child: list,
        });
        this.actor.add_child(this._scroll);
    }

    _place({x, y}) {
        const rect = new Mtk.Rectangle({x: Math.floor(x), y: Math.floor(y), width: 1, height: 1});
        const area = Main.layoutManager.getWorkAreaForMonitor(
            Math.max(0, global.display.get_monitor_index_for_rect(rect)));
        // Use the side of the word with room; if neither fits, shrink the list, so
        // the card never covers the word itself.
        const below = area.y + area.height - 8 - (y + GAP);
        const above = y - GAP - (area.y + 8);
        let [, , w, h] = this.actor.get_preferred_size();
        const goBelow = h <= below || below >= above;
        const room = goBelow ? below : above;
        if (h > room && this._scroll) {
            const listHeight = this._scroll.get_preferred_height(-1)[1];
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
            const height = Math.max(80, (listHeight - (h - room)) / scale);
            this._scroll.style = `max-height: ${Math.floor(height)}px;`;
            [, , w, h] = this.actor.get_preferred_size();
        }
        const left = Math.min(Math.max(x - w / 2, area.x + 8), area.x + area.width - w - 8);
        const top = Math.max(area.y + 8, goBelow ? y + GAP : y - GAP - h);
        this.actor.set_position(Math.round(left), Math.round(top));
    }

    /**
     * Close when a button is pressed outside the card. Other apps' clicks are not
     * delivered to the shell, so watch the button state. Do not infer clicks from user
     * activity: a finger resting on a touchpad also counts as activity.
     */
    _watch() {
        let armed = false;
        this._tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK_MS, () => {
            const p = pointer();
            const pressed = (p.mods & BUTTONS) !== 0;
            armed ||= !pressed;
            if (!armed || !pressed || this._contains(p))
                return GLib.SOURCE_CONTINUE;
            this._tick = 0;
            this.close();
            return GLib.SOURCE_REMOVE;
        });
    }

    _contains({x, y}) {
        const a = this.actor;
        return x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height;
    }

    close() {
        this.actor?.destroy();
    }
}

export default class QuickDictionary extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._card = new Card();
        this._wait = 0;
        this._cancel = null;
        this._bursts = [];
        this._lastAnnounce = 0;
        this._lastSeen = null;

        this._selection = global.display.get_selection();
        this._selection.connectObject('owner-changed',
            (_s, type) => this._onSelection(type), this);
        global.display.connectObject('notify::focus-window', () => this._dismiss(), this);
        Main.overview.connectObject('showing', () => this._dismiss(), this);

        Main.wm.addKeybinding('lookup-shortcut', this._settings, Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL, () => this._lookupSelection(false));

        this._button = new PanelMenu.Button(0.5, 'Quick Dictionary');
        this._button.add_child(new St.Icon({
            gicon: Gio.icon_new_for_string(`${this.path}/dictionary-symbolic.svg`),
            style_class: 'system-status-icon',
        }));
        const toggle = new PopupMenu.PopupSwitchMenuItem('Look up on double-click',
            this._settings.get_boolean('double-click'));
        toggle.connect('toggled', (_i, on) => this._settings.set_boolean('double-click', on));
        this._settings.connectObject('changed::double-click',
            () => toggle.setToggleState(this._settings.get_boolean('double-click')), this);
        this._button.menu.addMenuItem(toggle);
        this._button.menu.addAction('Look up selected text', () => this._lookupSelection(false));
        Main.panel.addToStatusArea(this.uuid, this._button);
    }

    disable() {
        this._dismiss();
        Main.wm.removeKeybinding('lookup-shortcut');
        this._selection.disconnectObject(this);
        global.display.disconnectObject(this);
        Main.overview.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._button.destroy();
        this._button = this._selection = this._settings = this._card = null;
    }

    _dismiss() {
        if (this._wait)
            GLib.source_remove(this._wait);
        this._wait = 0;
        this._cancel?.cancel();
        this._cancel = null;
        this._card.close();
    }

    _onSelection(type) {
        if (type !== Meta.SelectionType.SELECTION_PRIMARY)
            return;
        const now = GLib.get_monotonic_time() / 1000;
        if (now - this._lastAnnounce > BURST_MS)
            this._bursts = [...this._bursts.filter(t => now - t < DOUBLE_CLICK_MS), now];
        this._lastAnnounce = now;
        // Apps may announce the same selection again at any time; only a different
        // selection means the user has moved on.
        if (this._card.actor && !(pointer().mods & BUTTONS)) {
            const shown = this._shownText;
            St.Clipboard.get_default().get_text(St.ClipboardType.PRIMARY, (_c, text) => {
                if (this._card?.actor && this._shownText === shown && text !== shown)
                    this._selectionChanged();
            });
            return;
        }
        this._selectionChanged();
    }

    _selectionChanged() {
        this._dismiss();
        if (!this._settings.get_boolean('double-click'))
            return;
        // Some apps publish the selection on press, others on release. Keyboard
        // selections come with Shift or Ctrl held, or long after the last input.
        const {mods} = pointer();
        if ((mods & KEYS) || (!(mods & Clutter.ModifierType.BUTTON1_MASK) &&
            global.backend.get_core_idle_monitor().get_idletime() > 300))
            return;
        let releasedAt = 0;
        this._wait = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 30, () => {
            const now = GLib.get_monotonic_time();
            if (pointer().mods & BUTTONS)
                releasedAt = 0;
            else
                releasedAt ||= now;
            if (!releasedAt || now - releasedAt < SETTLE_MS * 1000)
                return GLib.SOURCE_CONTINUE;
            this._wait = 0;
            this._lookupSelection(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    /** With auto set, stay silent unless exactly one known word is selected. */
    _lookupSelection(auto) {
        this._dismiss();
        const cancel = this._cancel = new Gio.Cancellable();
        const at = pointer();
        St.Clipboard.get_default().get_text(St.ClipboardType.PRIMARY, (_c, text) => {
            if (cancel.is_cancelled())
                return;
            // Some apps, such as Papers, announce the existing selection again after
            // any single click. The same text only counts if it came from a
            // double-click, which announces at least twice.
            const repeat = text === this._lastSeen;
            this._lastSeen = text;
            const now = GLib.get_monotonic_time() / 1000;
            if (auto && repeat && this._bursts.filter(t => now - t < DOUBLE_CLICK_MS + SETTLE_MS).length < 2)
                return;
            const query = (text ?? '').trim().replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, '');
            if (!query || query.length > 60 || (auto && !WORD.test(query)))
                return;
            this._query(query, cancel).then(entry => {
                if (!cancel.is_cancelled() && (entry || !auto)) {
                    this._shownText = text;
                    this._card.show(query, entry, at);
                }
            }).catch(e => {
                if (cancel.is_cancelled())
                    return;
                console.error(e);
                Main.notifyError('Quick Dictionary', e.message);
            });
        });
    }

    _query(text, cancel) {
        return new Promise((resolve, reject) => {
            const proc = Gio.Subprocess.new(
                ['/usr/bin/python3', '-I', `${this.path}/lookup.py`, text],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            proc.communicate_utf8_async(null, cancel, (p, res) => {
                try {
                    const [, out, err] = p.communicate_utf8_finish(res);
                    if (!p.get_successful())
                        throw new Error(err.trim() || 'lookup failed');
                    resolve(JSON.parse(out));
                } catch (e) {
                    reject(e);
                }
            });
        });
    }
}
