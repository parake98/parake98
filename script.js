/**
 * Settings Management
 */
class Settings {
    constructor() {
        this.formUrl = localStorage.getItem('google_form_url') || '';
        this.todoUrl = localStorage.getItem('google_todo_url') || '';
    }

    save(formUrl, todoUrl) {
        this.formUrl = formUrl;
        this.todoUrl = todoUrl;
        localStorage.setItem('google_form_url', formUrl);
        localStorage.setItem('google_todo_url', todoUrl);
    }
}

/**
 * Integration Service (No-Code)
 */
class IntegrationService {
    constructor(settings) {
        this.settings = settings;
    }

    openCalendar(summary) {
        const baseUrl = 'https://calendar.google.com/calendar/render?action=TEMPLATE';
        const text = encodeURIComponent(summary);

        // Default to next hour
        const start = new Date();
        start.setHours(start.getHours() + 1, 0, 0, 0);
        const end = new Date(start);
        end.setHours(end.getHours() + 1);

        const formatTime = (date) => date.toISOString().replace(/-|:|\.\d\d\d/g, "");
        const dates = `${formatTime(start)}/${formatTime(end)}`;

        const url = `${baseUrl}&text=${text}&dates=${dates}`;
        window.open(url, '_blank');
        return true;
    }

    openForm(text, amount) {
        if (!this.settings.formUrl) {
            alert('Please configure your Google Form URL in Settings first.');
            return false;
        }

        let url = this.settings.formUrl;

        // Replace placeholders if the user followed instructions to use 'AMOUNT' and 'DESCRIPTION'
        // Also try to replace common dummy values if they used 0 or 'text'
        url = url.replace('AMOUNT', encodeURIComponent(amount))
            .replace('DESCRIPTION', encodeURIComponent(text));

        window.open(url, '_blank');
        return true;
    }
}

/**
 * Storage Service (Apps Script Sync)
 */
class StorageService {
    constructor(settings, onStatusChange) {
        this.settings = settings;
        this.onStatusChange = onStatusChange;
    }

    async loadRemote() {
        if (!this.settings.todoUrl) return null;

        try {
            this.onStatusChange('Syncing Todos...');
            const response = await fetch(this.settings.todoUrl);

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const text = await response.text();
            try {
                const data = JSON.parse(text);
                this.onStatusChange('Synced Todos');
                setTimeout(() => this.onStatusChange(''), 2000);
                return data;
            } catch (e) {
                console.error('JSON Parse Error:', text.substring(0, 100));
                if (text.includes('<!DOCTYPE html>') || text.includes('Google Accounts')) {
                    throw new Error('Auth Error: Script not public');
                }
                throw new Error('Invalid JSON response');
            }
        } catch (err) {
            console.error('Sync Load Error:', err);
            if (err.message.includes('Auth Error')) {
                this.onStatusChange('Error: Script must be "Anyone"');
                alert('Sync Error: It looks like your Google Script is not accessible.\n\nPlease ensure you deployed it with "Who has access: Anyone".');
            } else {
                this.onStatusChange('Sync Error');
            }
            return null;
        }
    }

    async saveRemote(todos) {
        if (!this.settings.todoUrl) return;

        try {
            this.onStatusChange('Saving Todos...');
            // Use text/plain to avoid CORS preflight options request which Apps Script might not handle
            await fetch(this.settings.todoUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'text/plain'
                },
                body: JSON.stringify(todos)
            });
            this.onStatusChange('Saved Todos');
            setTimeout(() => this.onStatusChange(''), 2000);
        } catch (err) {
            console.error('Sync Save Error:', err);
            this.onStatusChange('Save Error');
        }
    }
}

/**
 * Main Application
 */
class SmartInputApp {
    constructor() {
        this.settings = new Settings();
        this.integrationService = new IntegrationService(this.settings);
        this.storageService = new StorageService(this.settings, (s) => this.updateStatus(s));

        this.data = {
            events: [],
            expenses: [],
            todos: []
        };

        this.init();
    }

    async init() {
        this.cacheDOM();
        this.bindEvents();
        this.loadLocalData();

        // Try to load remote todos and merge/overwrite
        const remoteTodos = await this.storageService.loadRemote();
        if (remoteTodos) {
            this.data.todos = remoteTodos;
            this.renderAll();
            this.saveLocalData(false); // Save to local but don't trigger remote save again
        }

        this.renderAll();
    }

    cacheDOM() {
        this.input = document.getElementById('smartInput');
        this.statusIndicator = document.getElementById('statusIndicator');
        this.calendarList = document.getElementById('calendarList');
        this.expensesList = document.getElementById('expensesList');
        this.todoList = document.getElementById('todoList');

        this.authBtn = document.getElementById('authBtn'); // Will be hidden
        this.settingsBtn = document.getElementById('settingsBtn');
        this.settingsModal = document.getElementById('settingsModal');
        this.closeSettings = document.getElementById('closeSettings');
        this.saveSettings = document.getElementById('saveSettings');

        this.formUrlInput = document.getElementById('formUrl');
        this.todoUrlInput = document.getElementById('todoUrl');
    }

    bindEvents() {
        this.input.addEventListener('keypress', async (e) => {
            if (e.key === 'Enter' && this.input.value.trim() !== '') {
                await this.processInput(this.input.value.trim());
                this.input.value = '';
            }
        });

        // Auth button is no longer needed
        if (this.authBtn) this.authBtn.style.display = 'none';

        this.settingsBtn.addEventListener('click', () => {
            this.formUrlInput.value = this.settings.formUrl;
            this.todoUrlInput.value = this.settings.todoUrl;
            this.settingsModal.classList.remove('hidden');
        });

        this.closeSettings.addEventListener('click', () => {
            this.settingsModal.classList.add('hidden');
        });

        this.saveSettings.addEventListener('click', () => {
            this.settings.save(
                this.formUrlInput.value.trim(),
                this.todoUrlInput.value.trim()
            );
            this.settingsModal.classList.add('hidden');
            this.updateStatus('Settings Saved');
            setTimeout(() => {
                this.updateStatus('');
                location.reload(); // Reload to trigger sync
            }, 1000);
        });
    }

    updateStatus(text) {
        this.statusIndicator.textContent = text;
    }

    loadLocalData() {
        const stored = localStorage.getItem('smartInputData');
        if (stored) {
            this.data = JSON.parse(stored);
        }
    }

    saveLocalData(sync = true) {
        localStorage.setItem('smartInputData', JSON.stringify(this.data));
        if (sync) {
            this.storageService.saveRemote(this.data.todos);
        }
    }

    async processInput(text) {
        const category = this.categorize(text);
        const item = {
            id: Date.now(),
            text: text,
            timestamp: new Date().toISOString(),
            displayDate: new Date().toLocaleDateString(),
            googleId: null
        };

        // Optimistic UI update
        if (category === 'expense') {
            this.data.expenses.unshift(item);
        } else if (category === 'event') {
            this.data.events.unshift(item);
        } else {
            this.data.todos.unshift(item);
        }
        this.renderAll();
        this.saveLocalData(); // Triggers sync for todos

        // Integration Call
        try {
            if (category === 'expense') {
                this.updateStatus('Opening Form...');
                const amount = text.match(/\$\d+/)[0];
                this.integrationService.openForm(text, amount);
                this.updateStatus('Form Opened');
            } else if (category === 'event') {
                this.updateStatus('Opening Calendar...');
                this.integrationService.openCalendar(text);
                this.updateStatus('Calendar Opened');
            } else {
                // Todos are already syncing via saveLocalData -> saveRemote
            }
            setTimeout(() => this.updateStatus(''), 3000);
        } catch (err) {
            console.error(err);
            this.updateStatus('Error processing');
        }
    }

    categorize(text) {
        const expenseRegex = /\$\d+/;
        if (expenseRegex.test(text)) return 'expense';

        const dateKeywords = ['today', 'tomorrow', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec', ' at ', 'pm', 'am', ':'];
        const lowerText = text.toLowerCase();
        if (dateKeywords.some(keyword => lowerText.includes(keyword))) return 'event';

        return 'todo';
    }

    renderAll() {
        this.renderList(this.calendarList, this.data.events, 'event');
        this.renderList(this.expensesList, this.data.expenses, 'expense');
        this.renderList(this.todoList, this.data.todos, 'todo');
    }

    renderList(element, items, type) {
        element.innerHTML = items.map(item => `
            <li data-id="${item.id}">
                <div class="item-content">
                    <span>${this.escapeHtml(item.text)}</span>
                    <span class="date">${item.displayDate}</span>
                </div>
                <div class="item-actions">
                    <button class="action-btn delete-btn" onclick="app.deleteItem(${item.id}, '${type}')">🗑️</button>
                </div>
            </li>
        `).join('');
    }

    async deleteItem(id, type) {
        let message = 'Are you sure you want to delete this item?';

        if (type === 'event') {
            message = '⚠️ IMPORTANT: This will only delete the event from this app.\n\nYou must manually delete it from Google Calendar.\n\nAre you sure?';
        } else if (type === 'expense') {
            message = '⚠️ IMPORTANT: This will only delete the expense from this app.\n\nYou must manually delete it from your Google Form/Sheet.\n\nAre you sure?';
        }

        if (!confirm(message)) return;

        let list = type === 'event' ? this.data.events : (type === 'expense' ? this.data.expenses : this.data.todos);
        const index = list.findIndex(i => i.id === id);
        if (index === -1) return;

        list.splice(index, 1);
        this.renderAll();
        this.saveLocalData(); // Triggers sync for todos

        if (type === 'event') {
            if (confirm('Do you want to open Google Calendar now to delete it there?')) {
                window.open('https://calendar.google.com', '_blank');
            }
        }
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
}

// Global instance for inline onclick handlers
let app;
document.addEventListener('DOMContentLoaded', () => {
    app = new SmartInputApp();
});
