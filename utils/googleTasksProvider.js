import Goa from 'gi://Goa';
import Soup from 'gi://Soup?version=3.0';
import GLib from 'gi://GLib';

const TASKS_API_BASE = 'https://tasks.googleapis.com/tasks/v1';

function sendJsonRequest(session, method, url, token, bodyObj = null) {
    return new Promise((resolve, reject) => {
        const msg = Soup.Message.new(method, url);
        if (!msg) {
            reject(new Error(`Érvénytelen URL: ${url}`));
            return;
        }
        msg.request_headers.append('Authorization', `Bearer ${token}`);
        msg.request_headers.append('Accept', 'application/json');

        if (bodyObj !== null) {
            const encoder = new TextEncoder();
            const bytes = new GLib.Bytes(encoder.encode(JSON.stringify(bodyObj)));
            msg.set_request_body_from_bytes('application/json', bytes);
        }

        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (sess, res) => {
            try {
                const bytes = sess.send_and_read_finish(res);
                const status = msg.get_status();
                const dataArray = bytes ? bytes.toArray() : null;
                const rawText = dataArray && dataArray.length > 0
                    ? new TextDecoder('utf-8').decode(dataArray)
                    : '';

                if (status >= 200 && status < 300) {
                    resolve(rawText ? JSON.parse(rawText) : {});
                } else {
                    reject(new Error(`HTTP ${status}: ${rawText.replace(/\s+/g, ' ')}`));
                }
            } catch (e) {
                reject(e);
            }
        });
    });
}

export class GoogleTasksProvider {
    constructor() {
        this._session = new Soup.Session();
        this._client = null;
        this._oauth2 = null;
    }

    _ensureAccountObj() {
        if (this._accountObj) return this._accountObj;

        if (!this._client) {
            this._client = Goa.Client.new_sync(null);
        }

        const accounts = this._client.get_accounts();
        for (const obj of accounts) {
            const acc = obj.get_account();
            if (!acc) continue;

            const provider = acc.provider_type ?? acc.get_provider_type?.();
            if (provider !== 'google') continue;

            if (obj.get_oauth2_based()) {
                this._accountObj = obj;
                return obj;
            }
        }
        return null;
    }

    getAccessToken() {
        return new Promise((resolve) => {
            try {
                const obj = this._ensureAccountObj();
                const oauth2 = obj?.get_oauth2_based();
                if (!oauth2) {
                    resolve(null);
                    return;
                }

                oauth2.call_get_access_token(null, (proxy, res) => {
                    try {
                        let raw = proxy.call_get_access_token_finish(res);
                        if (raw && typeof raw.deepUnpack === 'function') {
                            raw = raw.deepUnpack();
                        }

                        let token = null;
                        if (typeof raw === 'string') {
                            token = raw;
                        } else if (Array.isArray(raw)) {
                            token = raw.find(item => typeof item === 'string' && item.length > 20) || null;
                        }

                        if (!token) {
                            console.warn('[TodoGOA] Ismeretlen token válasz (GNOME 48+):', typeof raw, JSON.stringify(raw));
                        }
                        resolve(token);
                    } catch (e) {
                        console.warn('[TodoGOA] Token lekérési hiba:', e.message);
                        this._accountObj = null;
                        resolve(null);
                    }
                });
            } catch (e) {
                console.warn('[TodoGOA] GOA kliens hiba:', e.message);
                resolve(null);
            }
        });
    }

    async fetchTaskLists() {
        const token = await this.getAccessToken();
        if (!token) {
            console.warn('[TodoGOA] Üres token érkezett');
            return [];
        }

        try {
            const url = `${TASKS_API_BASE}/users/@me/lists?maxResults=50`;
            const data = await sendJsonRequest(this._session, 'GET', url, token);
            //console.log(`[TodoGOA] Sikeres lekérés, listák száma: ${data?.items?.length ?? 0}`);
            if (!data || !Array.isArray(data.items)) return [];

            return data.items.map(list => ({
                id: list.id,
                title: list.title || 'Google Tasks',
            }));
        } catch (e) {
            console.warn('[TodoGOA] fetchTaskLists hiba:', e.message);
            return [];
        }
    }

    async fetchTasks(listId) {
        const token = await this.getAccessToken();
        if (!token || !listId) return null;

        const url = `${TASKS_API_BASE}/lists/${encodeURIComponent(listId)}/tasks?showCompleted=true&showHidden=true&maxResults=100`;
        const data = await sendJsonRequest(this._session, 'GET', url, token);
        if (!data || !Array.isArray(data.items)) return [];

        return data.items
            .filter(item => item.title && item.title.trim().length > 0 && !item.deleted)
            .map(item => ({
                id: item.id,
                text: item.title,
                done: item.status === 'completed',
            }));
    }

    async addTask(listId, title) {
        const token = await this.getAccessToken();
        if (!token || !listId) return null;

        const url = `${TASKS_API_BASE}/lists/${encodeURIComponent(listId)}/tasks`;
        const created = await sendJsonRequest(this._session, 'POST', url, token, {
            title,
            status: 'needsAction',
        });
        return created?.id ? { id: created.id, text: created.title, done: false } : null;
    }

    async toggleTask(listId, taskId, done) {
        const token = await this.getAccessToken();
        if (!token || !listId || !taskId) return false;

        const url = `${TASKS_API_BASE}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`;
        await sendJsonRequest(this._session, 'PATCH', url, token, {
            status: done ? 'completed' : 'needsAction',
            completed: done ? new Date().toISOString() : null,
        });
        return true;
    }

    async deleteTask(listId, taskId) {
        const token = await this.getAccessToken();
        if (!token || !listId || !taskId) return false;

        const url = `${TASKS_API_BASE}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`;
        await sendJsonRequest(this._session, 'DELETE', url, token);
        return true;
    }

    destroy() {
        if (this._session) {
            this._session.abort();
            this._session = null;
        }
        this._accountObj = null;
        this._client = null;
    }
}