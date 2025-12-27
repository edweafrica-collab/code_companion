/**
 * CodeCompanion - Content Script
 * Injects virtual pet companion into Scratch pages
 */

// ============================================
// Configuration
// ============================================
const CONFIG = {
    DEFAULT_POSITION: { x: null, y: null }, // null = bottom-right corner
    MARGIN: 20,
    PET_SIZE: 80, // Increased for better cat visibility
    GHOST_HOVER_DELAY: 2000,
    PETS: ['cat', 'robot', 'blob'],
    WALK_SPEED: 1.5, // pixels per frame
    WALK_INTERVAL: 50, // ms between walk steps
    WALK_DURATION: { min: 2000, max: 5000 }, // random walk duration
    IDLE_DURATION: { min: 3000, max: 8000 } // time between walks
};

// ============================================
// State Management
// ============================================
const STATES = {
    IDLE: 'idle',
    INTERACT: 'interact',
    FOCUSED: 'focused',
    SLEEPING: 'sleeping',
    WALKING: 'walking'
};

// ============================================
// Storage Manager (inline for content script)
// ============================================
const StorageManager = {
    DEFAULTS: {
        lastPosition: { x: null, y: null },
        selectedPet: 'cat',
        isMuted: false,
        isHidden: false
    },

    async load() {
        try {
            const result = await chrome.storage.local.get(Object.keys(this.DEFAULTS));
            return { ...this.DEFAULTS, ...result };
        } catch (error) {
            console.warn('CodeCompanion: Storage load failed, using defaults', error);
            return { ...this.DEFAULTS };
        }
    },

    async save(key, value) {
        try {
            await chrome.storage.local.set({ [key]: value });
        } catch (error) {
            console.warn('CodeCompanion: Storage save failed', error);
        }
    }
};

// ============================================
// Audio Manager (inline - Web Audio API)
// ============================================
const AudioManager = {
    audioContext: null,
    isMuted: false,

    init() {
        if (!this.audioContext) {
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
        }
    },

    setMuted(muted) {
        this.isMuted = muted;
    },

    playTone(frequency, duration, type = 'sine') {
        if (this.isMuted || !this.audioContext) return;
        try {
            const oscillator = this.audioContext.createOscillator();
            const gainNode = this.audioContext.createGain();
            oscillator.connect(gainNode);
            gainNode.connect(this.audioContext.destination);
            oscillator.frequency.value = frequency;
            oscillator.type = type;
            gainNode.gain.setValueAtTime(0.3, this.audioContext.currentTime);
            gainNode.gain.exponentialRampToValueAtTime(0.01, this.audioContext.currentTime + duration);
            oscillator.start(this.audioContext.currentTime);
            oscillator.stop(this.audioContext.currentTime + duration);
        } catch (error) {
            console.warn('CodeCompanion: Audio failed', error);
        }
    },

    playClick() {
        this.init();
        this.playTone(800, 0.1, 'sine');
        setTimeout(() => this.playTone(1000, 0.1, 'sine'), 50);
    },

    playSpecial() {
        this.init();
        this.playTone(523, 0.1, 'sine');
        setTimeout(() => this.playTone(659, 0.1, 'sine'), 100);
        setTimeout(() => this.playTone(784, 0.15, 'sine'), 200);
    },

    playSleep() {
        this.init();
        this.playTone(400, 0.3, 'triangle');
        setTimeout(() => this.playTone(300, 0.4, 'triangle'), 200);
    },

    playWake() {
        this.init();
        this.playTone(300, 0.15, 'triangle');
        setTimeout(() => this.playTone(450, 0.15, 'triangle'), 100);
    }
};

// ============================================
// State Machine
// ============================================
class PetStateMachine {
    constructor(onStateChange) {
        this.state = STATES.IDLE;
        this.onStateChange = onStateChange;
        this.focusTimer = null;
        this.sleepTimer = null;
        this.interactTimer = null;
        this.walkTimer = null;
        this.idleTimer = null;
        this.FOCUS_DEBOUNCE_MS = 10000;
        this.SLEEP_TIMEOUT_MS = 300000;
        this.INTERACT_DURATION_MS = 800;
        this.wasInFocus = false;
    }

    getState() { return this.state; }

    setState(newState) {
        if (this.state !== newState) {
            const oldState = this.state;
            this.state = newState;
            this.onStateChange(newState, oldState);
        }
    }

    handleClick(isDouble = false) {
        if (this.state === STATES.FOCUSED) {
            this.wasInFocus = true;
        }
        this.stopWalking();
        if (this.interactTimer) clearTimeout(this.interactTimer);
        this.setState(STATES.INTERACT);

        this.interactTimer = setTimeout(() => {
            if (this.wasInFocus) {
                this.setState(STATES.FOCUSED);
                this.wasInFocus = false;
            } else {
                this.setState(STATES.IDLE);
                this.scheduleWalk();
            }
            this.resetSleepTimer();
        }, this.INTERACT_DURATION_MS);
    }

    handleWorkActivity() {
        if (this.state === STATES.INTERACT) return;
        this.clearSleepTimer();
        this.stopWalking();
        if (this.state !== STATES.FOCUSED) {
            this.setState(STATES.FOCUSED);
        }
        this.resetFocusTimer();
    }

    handleMouseMove() {
        if (this.state === STATES.SLEEPING) {
            this.setState(STATES.IDLE);
            this.resetSleepTimer();
            this.scheduleWalk();
        }
    }

    resetFocusTimer() {
        if (this.focusTimer) clearTimeout(this.focusTimer);
        this.focusTimer = setTimeout(() => {
            if (this.state === STATES.FOCUSED) {
                this.setState(STATES.IDLE);
                this.resetSleepTimer();
                this.scheduleWalk();
            }
        }, this.FOCUS_DEBOUNCE_MS);
    }

    resetSleepTimer() {
        this.clearSleepTimer();
        this.sleepTimer = setTimeout(() => {
            if (this.state === STATES.IDLE || this.state === STATES.WALKING) {
                this.stopWalking();
                this.setState(STATES.SLEEPING);
            }
        }, this.SLEEP_TIMEOUT_MS);
    }

    clearSleepTimer() {
        if (this.sleepTimer) {
            clearTimeout(this.sleepTimer);
            this.sleepTimer = null;
        }
    }

    scheduleWalk() {
        if (this.idleTimer) clearTimeout(this.idleTimer);
        const delay = CONFIG.IDLE_DURATION.min + Math.random() * (CONFIG.IDLE_DURATION.max - CONFIG.IDLE_DURATION.min);
        this.idleTimer = setTimeout(() => {
            if (this.state === STATES.IDLE) {
                this.setState(STATES.WALKING);
            }
        }, delay);
    }

    stopWalking() {
        if (this.idleTimer) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
    }

    init() {
        this.setState(STATES.IDLE);
        this.resetSleepTimer();
        this.scheduleWalk();
    }
}

// ============================================
// Main CodeCompanion Class
// ============================================
class CodeCompanion {
    constructor() {
        this.settings = null;
        this.shadowRoot = null;
        this.petWrapper = null;
        this.settingsMenu = null;
        this.stateMachine = null;
        this.isDragging = false;
        this.dragOffset = { x: 0, y: 0 };
        this.ghostTimeout = null;
        this.lastClickTime = 0;

        // Walking system
        this.walkInterval = null;
        this.walkDirection = { x: 1, y: 0 };
        this.walkEndTime = 0;
    }

    async init() {
        console.log('CodeCompanion: Initializing...');

        // Load settings
        this.settings = await StorageManager.load();
        AudioManager.setMuted(this.settings.isMuted);

        // Create Shadow DOM
        this.createShadowDOM();

        // Initialize state machine
        this.stateMachine = new PetStateMachine((newState, oldState) => {
            this.onStateChange(newState, oldState);
        });
        this.stateMachine.init();

        // Setup event listeners
        this.setupEventListeners();

        // Position pet
        this.positionPet();

        // Apply visibility
        if (this.settings.isHidden) {
            this.petWrapper.classList.add('hidden');
        }

        // Listen for messages from popup
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            if (message.action === 'toggleVisibility') {
                this.setVisibility(message.visible);
                sendResponse({ success: true });
            } else if (message.action === 'getStatus') {
                sendResponse({
                    isHidden: this.settings.isHidden,
                    selectedPet: this.settings.selectedPet,
                    isMuted: this.settings.isMuted
                });
            }
        });

        console.log('CodeCompanion: Ready!');
    }

    setVisibility(visible) {
        this.settings.isHidden = !visible;
        this.petWrapper.classList.toggle('hidden', !visible);
        StorageManager.save('isHidden', !visible);

        // Update settings menu toggle if it exists
        const toggle = this.shadowRoot.querySelector('[data-setting="visibility"]');
        if (toggle) {
            toggle.classList.toggle('active', visible);
        }
    }

    createShadowDOM() {
        // Create host element
        const host = document.createElement('div');
        host.id = 'codecompanion-host';
        document.body.appendChild(host);

        // Attach shadow DOM
        this.shadowRoot = host.attachShadow({ mode: 'closed' });

        // Inject styles
        const styles = document.createElement('style');
        styles.textContent = this.getStyles();
        this.shadowRoot.appendChild(styles);

        // Create container
        const container = document.createElement('div');
        container.className = 'cc-container';

        // Create pet wrapper
        this.petWrapper = document.createElement('div');
        this.petWrapper.className = 'cc-pet-wrapper';
        this.petWrapper.setAttribute('data-state', 'idle');

        // Create pet element
        const petElement = document.createElement('div');
        petElement.className = 'cc-pet';
        petElement.innerHTML = this.getPetSVG(this.settings.selectedPet);

        // Create settings button
        const settingsBtn = document.createElement('button');
        settingsBtn.className = 'cc-settings-btn';
        settingsBtn.innerHTML = this.getGearIcon();
        settingsBtn.title = 'Settings';

        // Create settings menu
        this.settingsMenu = this.createSettingsMenu();

        // Assemble
        this.petWrapper.appendChild(petElement);
        this.petWrapper.appendChild(settingsBtn);
        this.petWrapper.appendChild(this.settingsMenu);
        container.appendChild(this.petWrapper);
        this.shadowRoot.appendChild(container);
    }

    createSettingsMenu() {
        const menu = document.createElement('div');
        menu.className = 'cc-settings-menu';

        menu.innerHTML = `
      <div class="cc-settings-title">🐾 CodeCompanion</div>
      
      <div class="cc-control">
        <span>Show Pet</span>
        <div class="cc-toggle ${!this.settings.isHidden ? 'active' : ''}" data-setting="visibility"></div>
      </div>
      
      <div class="cc-control">
        <span>Sound</span>
        <div class="cc-toggle ${!this.settings.isMuted ? 'active' : ''}" data-setting="sound"></div>
      </div>
      
      <div class="cc-control" style="flex-direction: column; align-items: flex-start;">
        <span style="margin-bottom: 8px;">Choose Pet</span>
        <div class="cc-pet-select">
          ${CONFIG.PETS.map(pet => `
            <div class="cc-pet-option ${this.settings.selectedPet === pet ? 'selected' : ''}" data-pet="${pet}">
              ${this.getPetSVGThumbnail(pet)}
            </div>
          `).join('')}
        </div>
      </div>
    `;

        return menu;
    }

    setupEventListeners() {
        // Settings button
        const settingsBtn = this.shadowRoot.querySelector('.cc-settings-btn');
        settingsBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleSettings();
        });

        // Settings menu interactions
        this.settingsMenu.addEventListener('click', (e) => {
            e.stopPropagation();
            const toggle = e.target.closest('.cc-toggle');
            const petOption = e.target.closest('.cc-pet-option');

            if (toggle) {
                this.handleToggle(toggle);
            } else if (petOption) {
                this.handlePetSelect(petOption);
            }
        });

        // Close settings when clicking outside
        document.addEventListener('click', () => {
            this.settingsMenu.classList.remove('open');
        });

        // Pet wrapper events
        this.petWrapper.addEventListener('mousedown', (e) => this.onMouseDown(e));
        this.petWrapper.addEventListener('click', (e) => this.onClick(e));

        // Ghost mode on hover
        this.petWrapper.addEventListener('mouseenter', () => this.startGhostTimer());
        this.petWrapper.addEventListener('mouseleave', () => this.cancelGhostMode());

        // Document events for dragging
        document.addEventListener('mousemove', (e) => this.onMouseMove(e));
        document.addEventListener('mouseup', () => this.onMouseUp());

        // Focus mode - work activity detection
        document.addEventListener('mousedown', () => this.stateMachine.handleWorkActivity(), true);
        document.addEventListener('keydown', () => this.stateMachine.handleWorkActivity(), true);

        // Wake from sleep on mouse move
        document.addEventListener('mousemove', () => {
            if (this.stateMachine.getState() === STATES.SLEEPING) {
                this.stateMachine.handleMouseMove();
            }
        }, { passive: true });
    }

    // ========================================
    // Event Handlers
    // ========================================

    onMouseDown(e) {
        if (e.target.closest('.cc-settings-btn') || e.target.closest('.cc-settings-menu')) {
            return;
        }

        // Stop walking when user grabs pet
        if (this.walkInterval) {
            this.stopWalkAnimation();
            this.stateMachine.setState(STATES.IDLE);
        }

        this.isDragging = true;
        const rect = this.petWrapper.getBoundingClientRect();
        this.dragOffset = {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
        this.petWrapper.style.cursor = 'grabbing';
        e.preventDefault();
    }

    onMouseMove(e) {
        if (!this.isDragging) return;

        const x = e.clientX - this.dragOffset.x;
        const y = e.clientY - this.dragOffset.y;

        // Clamp to viewport
        const maxX = window.innerWidth - CONFIG.PET_SIZE;
        const maxY = window.innerHeight - CONFIG.PET_SIZE;

        this.petWrapper.style.left = `${Math.max(0, Math.min(x, maxX))}px`;
        this.petWrapper.style.top = `${Math.max(0, Math.min(y, maxY))}px`;
        this.petWrapper.style.right = 'auto';
        this.petWrapper.style.bottom = 'auto';
    }

    onMouseUp() {
        if (this.isDragging) {
            this.isDragging = false;
            this.petWrapper.style.cursor = 'grab';

            // Save position
            const rect = this.petWrapper.getBoundingClientRect();
            StorageManager.save('lastPosition', { x: rect.left, y: rect.top });
        }
    }

    onClick(e) {
        if (e.target.closest('.cc-settings-btn') || e.target.closest('.cc-settings-menu')) {
            return;
        }

        // Detect double-click
        const now = Date.now();
        const isDouble = (now - this.lastClickTime) < 300;
        this.lastClickTime = now;

        if (isDouble) {
            this.petWrapper.classList.add('special');
            AudioManager.playSpecial();
        } else {
            this.petWrapper.classList.remove('special');
            AudioManager.playClick();
        }

        this.stateMachine.handleClick(isDouble);
    }

    // ========================================
    // Walking System
    // ========================================

    startWalkAnimation() {
        // Choose random direction
        const angle = Math.random() * Math.PI * 2;
        this.walkDirection = {
            x: Math.cos(angle),
            y: Math.sin(angle)
        };

        // Set walk duration
        const duration = CONFIG.WALK_DURATION.min + Math.random() * (CONFIG.WALK_DURATION.max - CONFIG.WALK_DURATION.min);
        this.walkEndTime = Date.now() + duration;

        // Update pet facing direction
        const petElement = this.shadowRoot.querySelector('.cc-pet');
        petElement.style.transform = this.walkDirection.x < 0 ? 'scaleX(-1)' : 'scaleX(1)';

        // Start walk interval
        this.walkInterval = setInterval(() => this.walkStep(), CONFIG.WALK_INTERVAL);
    }

    walkStep() {
        if (Date.now() > this.walkEndTime) {
            this.stopWalkAnimation();
            this.stateMachine.setState(STATES.IDLE);
            this.stateMachine.scheduleWalk();
            return;
        }

        const rect = this.petWrapper.getBoundingClientRect();
        let newX = rect.left + this.walkDirection.x * CONFIG.WALK_SPEED;
        let newY = rect.top + this.walkDirection.y * CONFIG.WALK_SPEED;

        // Bounce off walls
        const maxX = window.innerWidth - CONFIG.PET_SIZE;
        const maxY = window.innerHeight - CONFIG.PET_SIZE;

        if (newX <= 0 || newX >= maxX) {
            this.walkDirection.x *= -1;
            newX = Math.max(0, Math.min(newX, maxX));
            // Update facing direction
            const petElement = this.shadowRoot.querySelector('.cc-pet');
            petElement.style.transform = this.walkDirection.x < 0 ? 'scaleX(-1)' : 'scaleX(1)';
        }
        if (newY <= 0 || newY >= maxY) {
            this.walkDirection.y *= -1;
            newY = Math.max(0, Math.min(newY, maxY));
        }

        this.petWrapper.style.left = `${newX}px`;
        this.petWrapper.style.top = `${newY}px`;
        this.petWrapper.style.right = 'auto';
        this.petWrapper.style.bottom = 'auto';
    }

    stopWalkAnimation() {
        if (this.walkInterval) {
            clearInterval(this.walkInterval);
            this.walkInterval = null;
        }
        // Reset transform
        const petElement = this.shadowRoot.querySelector('.cc-pet');
        if (petElement) {
            petElement.style.transform = '';
        }
    }

    // ========================================
    // Ghost Mode
    // ========================================

    startGhostTimer() {
        this.cancelGhostMode();
        this.ghostTimeout = setTimeout(() => {
            this.petWrapper.classList.add('ghost');
        }, CONFIG.GHOST_HOVER_DELAY);
    }

    cancelGhostMode() {
        if (this.ghostTimeout) {
            clearTimeout(this.ghostTimeout);
            this.ghostTimeout = null;
        }
        this.petWrapper.classList.remove('ghost');
    }

    // ========================================
    // State Changes
    // ========================================

    onStateChange(newState, oldState) {
        this.petWrapper.setAttribute('data-state', newState);

        // Handle walking
        if (newState === STATES.WALKING) {
            this.startWalkAnimation();
        } else if (oldState === STATES.WALKING) {
            this.stopWalkAnimation();
        }

        // Play sounds for state transitions
        if (newState === STATES.SLEEPING && oldState !== STATES.SLEEPING) {
            AudioManager.playSleep();
        } else if (oldState === STATES.SLEEPING && newState === STATES.IDLE) {
            AudioManager.playWake();
        }
    }

    // ========================================
    // Settings
    // ========================================

    toggleSettings() {
        const isOpen = this.settingsMenu.classList.contains('open');

        if (!isOpen) {
            // Position menu dynamically to stay on screen
            this.positionSettingsMenu();
        }

        this.settingsMenu.classList.toggle('open');
    }

    positionSettingsMenu() {
        const rect = this.petWrapper.getBoundingClientRect();
        const menuHeight = 200; // Approximate menu height
        const menuWidth = 180;

        // Reset positions
        this.settingsMenu.style.top = '';
        this.settingsMenu.style.bottom = '';
        this.settingsMenu.style.left = '';
        this.settingsMenu.style.right = '';

        // Check if menu would go off bottom of screen
        if (rect.bottom + menuHeight + 20 > window.innerHeight) {
            // Open upward
            this.settingsMenu.style.bottom = '100%';
            this.settingsMenu.style.top = 'auto';
            this.settingsMenu.style.marginBottom = '8px';
            this.settingsMenu.style.marginTop = '0';
        } else {
            // Open downward (default)
            this.settingsMenu.style.top = '100%';
            this.settingsMenu.style.bottom = 'auto';
            this.settingsMenu.style.marginTop = '8px';
            this.settingsMenu.style.marginBottom = '0';
        }

        // Check if menu would go off right of screen
        if (rect.right + menuWidth > window.innerWidth) {
            // Align to right edge of pet
            this.settingsMenu.style.right = '0';
            this.settingsMenu.style.left = 'auto';
        } else if (rect.left < menuWidth) {
            // Align to left edge of pet
            this.settingsMenu.style.left = '0';
            this.settingsMenu.style.right = 'auto';
        }
    }

    handleToggle(toggle) {
        const setting = toggle.dataset.setting;
        toggle.classList.toggle('active');
        const isActive = toggle.classList.contains('active');

        if (setting === 'visibility') {
            this.settings.isHidden = !isActive;
            this.petWrapper.classList.toggle('hidden', !isActive);
            StorageManager.save('isHidden', !isActive);
        } else if (setting === 'sound') {
            this.settings.isMuted = !isActive;
            AudioManager.setMuted(!isActive);
            StorageManager.save('isMuted', !isActive);
        }
    }

    handlePetSelect(option) {
        const pet = option.dataset.pet;
        if (pet === this.settings.selectedPet) return;

        // Update selection UI
        this.shadowRoot.querySelectorAll('.cc-pet-option').forEach(opt => {
            opt.classList.toggle('selected', opt.dataset.pet === pet);
        });

        // Update pet
        this.settings.selectedPet = pet;
        this.shadowRoot.querySelector('.cc-pet').innerHTML = this.getPetSVG(pet);
        StorageManager.save('selectedPet', pet);
    }

    // ========================================
    // Positioning
    // ========================================

    positionPet() {
        const pos = this.settings.lastPosition;

        if (pos.x !== null && pos.y !== null) {
            // Use saved position (clamped to viewport)
            const maxX = window.innerWidth - CONFIG.PET_SIZE;
            const maxY = window.innerHeight - CONFIG.PET_SIZE;
            this.petWrapper.style.left = `${Math.max(0, Math.min(pos.x, maxX))}px`;
            this.petWrapper.style.top = `${Math.max(0, Math.min(pos.y, maxY))}px`;
        } else {
            // Default: bottom-right corner
            this.petWrapper.style.right = `${CONFIG.MARGIN}px`;
            this.petWrapper.style.bottom = `${CONFIG.MARGIN}px`;
        }
    }

    // ========================================
    // SVG Assets (inline for minimal bundle)
    // ========================================

    getPetSVG(pet) {
        const svgs = {
            // Enhanced realistic cat with legs for walking
            cat: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" width="80" height="80">
        <!-- Shadow -->
        <ellipse fill="rgba(0,0,0,0.1)" cx="40" cy="72" rx="22" ry="5"/>
        
        <!-- Tail -->
        <path fill="none" stroke="#E8A060" stroke-width="6" stroke-linecap="round" 
              d="M58,52 Q72,45 68,32" class="cc-tail"/>
        
        <!-- Back legs -->
        <ellipse fill="#D4915A" cx="52" cy="62" rx="6" ry="10"/>
        <ellipse fill="#D4915A" cx="28" cy="62" rx="6" ry="10"/>
        
        <!-- Body -->
        <ellipse fill="#FFB347" cx="40" cy="48" rx="22" ry="16"/>
        
        <!-- Front legs -->
        <rect fill="#FFB347" x="24" y="52" width="8" height="16" rx="4"/>
        <rect fill="#FFB347" x="48" y="52" width="8" height="16" rx="4"/>
        
        <!-- Paws -->
        <ellipse fill="#FFCC99" cx="28" cy="68" rx="5" ry="3"/>
        <ellipse fill="#FFCC99" cx="52" cy="68" rx="5" ry="3"/>
        
        <!-- Head -->
        <circle fill="#FFB347" cx="40" cy="28" r="20"/>
        
        <!-- Ears -->
        <polygon fill="#FFB347" points="24,18 18,2 32,12"/>
        <polygon fill="#FFB347" points="56,18 62,2 48,12"/>
        <polygon fill="#FFCC99" points="25,16 21,6 30,13"/>
        <polygon fill="#FFCC99" points="55,16 59,6 50,13"/>
        
        <!-- Face -->
        <!-- Eyes -->
        <ellipse fill="#333" cx="33" cy="26" rx="4" ry="5"/>
        <ellipse fill="#333" cx="47" cy="26" rx="4" ry="5"/>
        <ellipse fill="#4A4" cx="33" cy="26" rx="3" ry="4"/>
        <ellipse fill="#4A4" cx="47" cy="26" rx="3" ry="4"/>
        <circle fill="#222" cx="33" cy="26" r="2"/>
        <circle fill="#222" cx="47" cy="26" r="2"/>
        <circle fill="#FFF" cx="34" cy="24" r="1.5"/>
        <circle fill="#FFF" cx="48" cy="24" r="1.5"/>
        
        <!-- Nose -->
        <ellipse fill="#FF8888" cx="40" cy="34" rx="3" ry="2.5"/>
        
        <!-- Mouth -->
        <path fill="none" stroke="#333" stroke-width="1.5" stroke-linecap="round"
              d="M40,36 Q40,40 36,41"/>
        <path fill="none" stroke="#333" stroke-width="1.5" stroke-linecap="round"
              d="M40,36 Q40,40 44,41"/>
        
        <!-- Whiskers -->
        <g stroke="#444" stroke-width="1" opacity="0.7">
          <line x1="12" y1="30" x2="26" y2="32"/>
          <line x1="12" y1="35" x2="26" y2="35"/>
          <line x1="14" y1="40" x2="26" y2="38"/>
          <line x1="54" y1="32" x2="68" y2="30"/>
          <line x1="54" y1="35" x2="68" y2="35"/>
          <line x1="54" y1="38" x2="66" y2="40"/>
        </g>
        
        <!-- Chest fluff -->
        <ellipse fill="#FFE4C4" cx="40" cy="45" rx="8" ry="6"/>
      </svg>`,

            robot: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" width="80" height="80">
        <!-- Shadow -->
        <ellipse fill="rgba(0,0,0,0.1)" cx="40" cy="74" rx="18" ry="4"/>
        
        <!-- Legs -->
        <rect fill="#4A90D9" x="26" y="58" width="10" height="14" rx="3"/>
        <rect fill="#4A90D9" x="44" y="58" width="10" height="14" rx="3"/>
        <rect fill="#3478C2" x="24" y="70" width="14" height="6" rx="3"/>
        <rect fill="#3478C2" x="42" y="70" width="14" height="6" rx="3"/>
        
        <!-- Body -->
        <rect fill="#5DADE2" x="22" y="38" width="36" height="24" rx="6"/>
        <rect fill="#3498DB" x="28" y="44" width="24" height="14" rx="4"/>
        
        <!-- Chest lights -->
        <circle fill="#2ECC71" cx="34" cy="51" r="3"/>
        <circle fill="#E74C3C" cx="40" cy="51" r="3"/>
        <circle fill="#F1C40F" cx="46" cy="51" r="3"/>
        
        <!-- Arms -->
        <rect fill="#4A90D9" x="12" y="42" width="10" height="16" rx="4"/>
        <rect fill="#4A90D9" x="58" y="42" width="10" height="16" rx="4"/>
        <circle fill="#5DADE2" cx="17" cy="60" r="5"/>
        <circle fill="#5DADE2" cx="63" cy="60" r="5"/>
        
        <!-- Neck -->
        <rect fill="#3478C2" x="34" y="32" width="12" height="8" rx="2"/>
        
        <!-- Head -->
        <rect fill="#5DADE2" x="20" y="8" width="40" height="28" rx="8"/>
        
        <!-- Face screen -->
        <rect fill="#2C3E50" x="26" y="14" width="28" height="16" rx="4"/>
        
        <!-- Eyes -->
        <rect fill="#3498DB" x="30" y="18" width="8" height="8" rx="2"/>
        <rect fill="#3498DB" x="42" y="18" width="8" height="8" rx="2"/>
        <rect fill="#FFF" x="32" y="19" width="3" height="3" rx="1"/>
        <rect fill="#FFF" x="44" y="19" width="3" height="3" rx="1"/>
        
        <!-- Antenna -->
        <line stroke="#3478C2" stroke-width="3" x1="40" y1="8" x2="40" y2="0"/>
        <circle fill="#E74C3C" cx="40" cy="0" r="4">
          <animate attributeName="opacity" values="1;0.3;1" dur="1s" repeatCount="indefinite"/>
        </circle>
        
        <!-- Ears -->
        <rect fill="#4A90D9" x="14" y="16" width="6" height="12" rx="2"/>
        <rect fill="#4A90D9" x="60" y="16" width="6" height="12" rx="2"/>
      </svg>`,

            blob: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" width="80" height="80">
        <!-- Shadow -->
        <ellipse fill="rgba(0,0,0,0.1)" cx="40" cy="72" rx="28" ry="6"/>
        
        <!-- Blob body with wobble effect -->
        <ellipse fill="#E090E0" cx="40" cy="70" rx="30" ry="8"/>
        <ellipse fill="#E8A0E8" cx="40" cy="44" rx="32" ry="28"/>
        
        <!-- Highlight -->
        <ellipse fill="#F0C0F0" cx="28" cy="32" rx="10" ry="8" opacity="0.6"/>
        <ellipse fill="#F8D8F8" cx="24" cy="28" rx="4" ry="3" opacity="0.8"/>
        
        <!-- Eyes -->
        <ellipse fill="#FFF" cx="30" cy="42" rx="8" ry="10"/>
        <ellipse fill="#FFF" cx="50" cy="42" rx="8" ry="10"/>
        <ellipse fill="#333" cx="32" cy="44" rx="5" ry="6"/>
        <ellipse fill="#333" cx="52" cy="44" rx="5" ry="6"/>
        <circle fill="#FFF" cx="34" cy="42" r="2"/>
        <circle fill="#FFF" cx="54" cy="42" r="2"/>
        
        <!-- Blush -->
        <ellipse fill="#FFB6C1" cx="20" cy="52" rx="6" ry="4" opacity="0.5"/>
        <ellipse fill="#FFB6C1" cx="60" cy="52" rx="6" ry="4" opacity="0.5"/>
        
        <!-- Smile -->
        <path fill="none" stroke="#333" stroke-width="3" stroke-linecap="round"
              d="M30,58 Q40,68 50,58"/>
        
        <!-- Little arms -->
        <ellipse fill="#D080D0" cx="10" cy="48" rx="8" ry="6"/>
        <ellipse fill="#D080D0" cx="70" cy="48" rx="8" ry="6"/>
      </svg>`
        };
        return svgs[pet] || svgs.cat;
    }

    getPetSVGThumbnail(pet) {
        return `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;">${this.getPetSVG(pet).replace('width="80"', 'width="28"').replace('height="80"', 'height="28"')}</div>`;
    }

    getGearIcon() {
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 15.5A3.5 3.5 0 0 1 8.5 12 3.5 3.5 0 0 1 12 8.5a3.5 3.5 0 0 1 3.5 3.5 3.5 3.5 0 0 1-3.5 3.5m7.43-2.53c.04-.32.07-.64.07-.97 0-.33-.03-.66-.07-1l2.11-1.63c.19-.15.24-.42.12-.64l-2-3.46c-.12-.22-.39-.31-.61-.22l-2.49 1c-.52-.39-1.06-.73-1.69-.98l-.37-2.65A.506.506 0 0 0 14 2h-4c-.25 0-.46.18-.5.42l-.37 2.65c-.63.25-1.17.59-1.69.98l-2.49-1c-.22-.09-.49 0-.61.22l-2 3.46c-.13.22-.07.49.12.64L4.57 11c-.04.34-.07.67-.07 1 0 .33.03.65.07.97l-2.11 1.66c-.19.15-.25.42-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1.01c.52.4 1.06.74 1.69.99l.37 2.65c.04.24.25.42.5.42h4c.25 0 .46-.18.5-.42l.37-2.65c.63-.26 1.17-.59 1.69-.99l2.49 1.01c.22.08.49 0 .61-.22l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.66Z"/></svg>`;
    }

    getStyles() {
        return `
      :host {
        --cc-primary: #5D5FEF;
        --cc-secondary: #FF6B6B;
        --cc-bg: #FFFFFF;
        --cc-text: #333333;
        --cc-shadow: rgba(0, 0, 0, 0.15);
        --cc-transition: 0.3s ease;
      }

      .cc-container {
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
        z-index: 9999;
      }

      .cc-pet-wrapper {
        position: absolute;
        pointer-events: auto;
        cursor: grab;
        user-select: none;
        transition: opacity var(--cc-transition);
      }

      .cc-pet-wrapper:active { cursor: grabbing; }
      .cc-pet-wrapper.hidden { display: none; }
      .cc-pet-wrapper.ghost { opacity: 0.2; }

      .cc-pet {
        width: 80px;
        height: 80px;
        filter: drop-shadow(2px 4px 6px var(--cc-shadow));
        transition: transform 0.1s ease;
      }

      .cc-pet-wrapper:hover .cc-pet { filter: drop-shadow(2px 4px 8px var(--cc-shadow)) brightness(1.05); }

      /* IDLE - Gentle breathing */
      .cc-pet-wrapper[data-state="idle"] .cc-pet {
        animation: cc-idle 2s ease-in-out infinite;
      }

      @keyframes cc-idle {
        0%, 100% { transform: translateY(0) scale(1); }
        50% { transform: translateY(-3px) scale(1.02); }
      }

      /* WALKING - Bounce walk */
      .cc-pet-wrapper[data-state="walking"] .cc-pet {
        animation: cc-walk 0.3s ease-in-out infinite;
      }

      @keyframes cc-walk {
        0%, 100% { transform: translateY(0) rotate(-2deg); }
        50% { transform: translateY(-4px) rotate(2deg); }
      }

      /* Tail wag for walking cat */
      .cc-pet-wrapper[data-state="walking"] .cc-tail {
        animation: cc-tail-wag 0.4s ease-in-out infinite;
        transform-origin: 58px 52px;
      }

      @keyframes cc-tail-wag {
        0%, 100% { transform: rotate(-10deg); }
        50% { transform: rotate(10deg); }
      }

      /* INTERACT - Bounce */
      .cc-pet-wrapper[data-state="interact"] .cc-pet {
        animation: cc-bounce 0.5s ease-out;
      }

      @keyframes cc-bounce {
        0% { transform: scale(1) rotate(0deg); }
        25% { transform: scale(1.2) rotate(-10deg); }
        50% { transform: scale(0.9) rotate(10deg); }
        75% { transform: scale(1.1) rotate(-5deg); }
        100% { transform: scale(1) rotate(0deg); }
      }

      /* INTERACT Special - Rainbow */
      .cc-pet-wrapper[data-state="interact"].special .cc-pet {
        animation: cc-special 0.8s ease-out;
      }

      @keyframes cc-special {
        0% { transform: scale(1) rotate(0deg); filter: drop-shadow(2px 4px 6px var(--cc-shadow)) hue-rotate(0deg); }
        25% { transform: scale(1.3) rotate(-15deg); filter: drop-shadow(2px 4px 10px var(--cc-secondary)) hue-rotate(90deg); }
        50% { transform: scale(0.8) rotate(15deg); filter: drop-shadow(2px 4px 10px var(--cc-primary)) hue-rotate(180deg); }
        75% { transform: scale(1.15) rotate(-5deg); filter: drop-shadow(2px 4px 10px var(--cc-secondary)) hue-rotate(270deg); }
        100% { transform: scale(1) rotate(0deg); filter: drop-shadow(2px 4px 6px var(--cc-shadow)) hue-rotate(360deg); }
      }

      /* FOCUSED - Still */
      .cc-pet-wrapper[data-state="focused"] .cc-pet {
        animation: none;
        opacity: 0.5;
        transform: scale(0.9);
        filter: drop-shadow(2px 4px 6px var(--cc-shadow)) grayscale(0.3);
      }

      /* SLEEPING - Breathing */
      .cc-pet-wrapper[data-state="sleeping"] .cc-pet {
        animation: cc-sleep 4s ease-in-out infinite;
        opacity: 0.4;
        filter: drop-shadow(2px 4px 6px var(--cc-shadow)) grayscale(0.5);
      }

      @keyframes cc-sleep {
        0%, 100% { transform: scale(0.95) translateY(2px); }
        50% { transform: scale(1) translateY(0); }
      }

      /* Settings Button - Now more visible */
      .cc-settings-btn {
        position: absolute;
        top: -4px;
        right: -4px;
        width: 28px;
        height: 28px;
        background: var(--cc-bg);
        border: 2px solid #eee;
        border-radius: 50%;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 2px 8px var(--cc-shadow);
        transition: transform var(--cc-transition), background var(--cc-transition), border-color var(--cc-transition);
        pointer-events: auto;
        z-index: 10;
      }

      .cc-settings-btn:hover {
        transform: rotate(90deg) scale(1.1);
        background: var(--cc-primary);
        border-color: var(--cc-primary);
      }

      .cc-settings-btn:hover svg { fill: white; }

      .cc-settings-btn svg {
        width: 16px;
        height: 16px;
        fill: var(--cc-text);
        transition: fill var(--cc-transition);
      }

      /* Settings Menu - Dynamic positioning */
      .cc-settings-menu {
        position: absolute;
        background: var(--cc-bg);
        border-radius: 12px;
        box-shadow: 0 4px 20px var(--cc-shadow);
        padding: 12px;
        min-width: 180px;
        opacity: 0;
        visibility: hidden;
        transform: translateY(-10px);
        transition: all var(--cc-transition);
        pointer-events: auto;
        z-index: 20;
        /* Default position */
        top: 100%;
        right: 0;
        margin-top: 8px;
      }

      .cc-settings-menu.open {
        opacity: 1;
        visibility: visible;
        transform: translateY(0);
      }

      .cc-settings-title {
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        font-size: 12px;
        font-weight: 600;
        color: var(--cc-text);
        margin-bottom: 12px;
        padding-bottom: 8px;
        border-bottom: 1px solid #eee;
      }

      .cc-control {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 10px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        font-size: 13px;
        color: var(--cc-text);
      }

      .cc-control:last-child { margin-bottom: 0; }

      .cc-toggle {
        position: relative;
        width: 40px;
        height: 22px;
        background: #ddd;
        border-radius: 11px;
        cursor: pointer;
        transition: background var(--cc-transition);
      }

      .cc-toggle.active { background: var(--cc-primary); }

      .cc-toggle::after {
        content: '';
        position: absolute;
        top: 2px;
        left: 2px;
        width: 18px;
        height: 18px;
        background: white;
        border-radius: 50%;
        box-shadow: 0 1px 3px var(--cc-shadow);
        transition: left var(--cc-transition);
      }

      .cc-toggle.active::after { left: 20px; }

      .cc-pet-select {
        display: flex;
        gap: 8px;
      }

      .cc-pet-option {
        width: 40px;
        height: 40px;
        border: 2px solid transparent;
        border-radius: 8px;
        cursor: pointer;
        padding: 4px;
        background: #f5f5f5;
        transition: all var(--cc-transition);
      }

      .cc-pet-option:hover { background: #e5e5e5; }

      .cc-pet-option.selected {
        border-color: var(--cc-primary);
        background: #EEF0FF;
      }
    `;
    }
}

// ============================================
// Initialize
// ============================================
const companion = new CodeCompanion();
companion.init();
