/**
 * Storage Manager - Chrome storage wrapper with defaults
 */
const StorageManager = {
    DEFAULTS: {
        lastPosition: { x: null, y: null }, // null = use default position (bottom-right)
        selectedPet: 'cat',
        isMuted: false,
        isHidden: false
    },

    /**
     * Load all settings from storage
     * @returns {Promise<Object>} Settings object with defaults applied
     */
    async load() {
        try {
            const result = await chrome.storage.local.get(Object.keys(this.DEFAULTS));
            return { ...this.DEFAULTS, ...result };
        } catch (error) {
            console.warn('CodeCompanion: Storage load failed, using defaults', error);
            return { ...this.DEFAULTS };
        }
    },

    /**
     * Save a single setting
     * @param {string} key - Setting key
     * @param {*} value - Setting value
     */
    async save(key, value) {
        try {
            await chrome.storage.local.set({ [key]: value });
        } catch (error) {
            console.warn('CodeCompanion: Storage save failed', error);
        }
    },

    /**
     * Save multiple settings at once
     * @param {Object} settings - Object of key-value pairs
     */
    async saveMultiple(settings) {
        try {
            await chrome.storage.local.set(settings);
        } catch (error) {
            console.warn('CodeCompanion: Storage save failed', error);
        }
    }
};

export default StorageManager;
