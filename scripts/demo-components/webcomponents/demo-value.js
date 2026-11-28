// Beispielkomponente der SmartVis-Demo nach dem Vertrag von @iobroker/web-components (ohne Framework)
class DemoValue extends HTMLElement {
    #socket = null;
    #settings = {};
    #subscribed = null;
    #state = null;
    #object = null;
    #onState = (id, state) => {
        if (id === this.#subscribed) {
            this.#state = state;
            this.#render();
        }
    };

    constructor() {
        super();
        this.attachShadow({ mode: 'open' }).innerHTML = `
            <style>
                :host { display: block; width: 100%; height: 100%; container-type: size; color: inherit; font: inherit; }
                .box { height: 100%; display: grid; align-content: center; gap: 8px; cursor: default; }
                .box.toggle { cursor: pointer; }
                .name { font-size: max(13px, 6cqmin); opacity: .7; }
                .value { font-size: max(24px, 22cqmin); font-weight: 700; font-variant-numeric: tabular-nums; }
                .bar { height: 10px; border-radius: 5px; background: var(--iob-divider, #ddd); overflow: hidden; }
                .bar > span { display: block; height: 100%; width: 0; border-radius: 5px; transition: width .4s; }
            </style>
            <div class="box"><span class="name"></span><span class="value">–</span><div class="bar"><span></span></div></div>`;
        this.shadowRoot.querySelector('.box').addEventListener('click', () => this.#click());
    }

    set socket(socket) {
        this.#socket = socket;
        this.#update();
    }
    get socket() {
        return this.#socket;
    }
    set settings(settings) {
        this.#settings = settings || {};
        this.#update();
    }
    get settings() {
        return this.#settings;
    }

    connectedCallback() {
        this.#update();
    }
    disconnectedCallback() {
        this.#unsubscribe();
    }

    async #update() {
        const oid = this.#settings.oid;
        if (!this.isConnected || !this.#socket || oid === this.#subscribed) {
            this.#render();
            return;
        }
        this.#unsubscribe();
        this.#subscribed = oid || null;
        this.#state = null;
        this.#object = null;
        if (oid) {
            this.#object = await this.#socket.getObject(oid).catch(() => null);
            await this.#socket.subscribeState(oid, this.#onState).catch(() => undefined);
        }
        this.#render();
    }

    #unsubscribe() {
        if (this.#subscribed && this.#socket) {
            this.#socket.unsubscribeState(this.#subscribed, this.#onState);
        }
        this.#subscribed = null;
    }

    #click() {
        if (this.editMode || !this.#settings.toggle || !this.#subscribed || typeof this.#state?.val !== 'boolean') {
            return;
        }
        this.#socket.setState(this.#subscribed, !this.#state.val);
    }

    #render() {
        const root = this.shadowRoot;
        const name = this.#object?.common?.name;
        const lang = this.#socket?.systemLang || 'en';
        root.querySelector('.name').textContent =
            (typeof name === 'object' ? name?.[lang] || name?.en : name) || this.#settings.oid || 'Choose a state';
        const val = this.#state?.val;
        const unit = this.#object?.common?.unit || '';
        root.querySelector('.value').textContent =
            val === undefined || val === null ? '–' : typeof val === 'number' ? `${Math.round(val * 10) / 10} ${unit}` : String(val);
        const max = Number(this.#settings.max) || 100;
        const pct = typeof val === 'number' ? Math.max(0, Math.min(100, (val / max) * 100)) : val === true ? 100 : 0;
        const bar = root.querySelector('.bar > span');
        bar.style.width = `${pct}%`;
        bar.style.background = this.#settings.color || 'var(--iob-primary, #2563eb)';
        root.querySelector('.box').classList.toggle('toggle', !!this.#settings.toggle);
    }
}

if (!customElements.get('smartvis-demo-value')) {
    customElements.define('smartvis-demo-value', DemoValue);
}
