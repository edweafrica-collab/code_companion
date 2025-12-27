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
    PETS: ['cat', 'robot', 'chicken'],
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
            // SEGMENTED CAT - Quadrupedal with animatable parts
            cat: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" width="80" height="80" class="cc-pet-cat">
        <!-- Dynamic Shadow (scales during jump) -->
        <ellipse class="cc-shadow" fill="rgba(0,0,0,0.15)" cx="40" cy="74" rx="24" ry="5"/>
        
        <!-- TAIL (animatable with sine wave) -->
        <g class="cc-cat-tail" style="transform-origin: 56px 48px;">
          <path fill="none" stroke="#E8A060" stroke-width="5" stroke-linecap="round" 
                d="M56,48 Q68,42 72,30 Q74,24 70,20"/>
          <circle fill="#D4915A" cx="70" cy="20" r="4"/>
        </g>
        
        <!-- BACK LEFT LEG -->
        <g class="cc-cat-leg-bl" style="transform-origin: 28px 52px;">
          <rect fill="#D4915A" x="24" y="52" width="8" height="18" rx="4"/>
          <ellipse fill="#FFCC99" cx="28" cy="70" rx="5" ry="3"/>
        </g>
        
        <!-- BACK RIGHT LEG -->
        <g class="cc-cat-leg-br" style="transform-origin: 48px 52px;">
          <rect fill="#D4915A" x="44" y="52" width="8" height="18" rx="4"/>
          <ellipse fill="#FFCC99" cx="48" cy="70" rx="5" ry="3"/>
        </g>
        
        <!-- BODY (torso) -->
        <ellipse class="cc-cat-body" fill="#FFB347" cx="40" cy="48" rx="22" ry="14"/>
        <ellipse fill="#FFE4C4" cx="40" cy="52" rx="10" ry="6" opacity="0.7"/>
        
        <!-- FRONT LEFT LEG -->
        <g class="cc-cat-leg-fl" style="transform-origin: 30px 50px;">
          <rect fill="#FFB347" x="26" y="50" width="8" height="20" rx="4"/>
          <ellipse fill="#FFCC99" cx="30" cy="70" rx="5" ry="3"/>
        </g>
        
        <!-- FRONT RIGHT LEG -->
        <g class="cc-cat-leg-fr" style="transform-origin: 50px 50px;">
          <rect fill="#FFB347" x="46" y="50" width="8" height="20" rx="4"/>
          <ellipse fill="#FFCC99" cx="50" cy="70" rx="5" ry="3"/>
        </g>
        
        <!-- HEAD -->
        <g class="cc-cat-head">
          <circle fill="#FFB347" cx="40" cy="28" r="20"/>
          
          <!-- Ears -->
          <polygon fill="#FFB347" points="22,18 16,0 32,12"/>
          <polygon fill="#FFB347" points="58,18 64,0 48,12"/>
          <polygon fill="#FFCC99" points="23,15 19,4 29,12"/>
          <polygon fill="#FFCC99" points="57,15 61,4 51,12"/>
          
          <!-- Eyes (animated during reactions) -->
          <g class="cc-cat-eyes">
            <ellipse fill="#333" cx="33" cy="26" rx="4" ry="5"/>
            <ellipse fill="#333" cx="47" cy="26" rx="4" ry="5"/>
            <ellipse fill="#6B6" cx="33" cy="26" rx="3" ry="4"/>
            <ellipse fill="#6B6" cx="47" cy="26" rx="3" ry="4"/>
            <circle fill="#222" cx="33" cy="26" r="2"/>
            <circle fill="#222" cx="47" cy="26" r="2"/>
            <circle fill="#FFF" cx="34" cy="24" r="1.5"/>
            <circle fill="#FFF" cx="48" cy="24" r="1.5"/>
          </g>
          
          <!-- Nose -->
          <ellipse fill="#FF8888" cx="40" cy="34" rx="3" ry="2.5"/>
          
          <!-- Mouth -->
          <path fill="none" stroke="#333" stroke-width="1.5" stroke-linecap="round" d="M40,36 Q38,40 35,40"/>
          <path fill="none" stroke="#333" stroke-width="1.5" stroke-linecap="round" d="M40,36 Q42,40 45,40"/>
          
          <!-- Whiskers -->
          <g stroke="#555" stroke-width="1" opacity="0.6">
            <line x1="10" y1="30" x2="26" y2="32"/>
            <line x1="10" y1="35" x2="26" y2="35"/>
            <line x1="12" y1="40" x2="26" y2="38"/>
            <line x1="54" y1="32" x2="70" y2="30"/>
            <line x1="54" y1="35" x2="70" y2="35"/>
            <line x1="54" y1="38" x2="68" y2="40"/>
          </g>
        </g>
      </svg>`,

            // SEGMENTED ROBOT - Mechanical with wheels and LEDs
            robot: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" width="80" height="80" class="cc-pet-robot">
        <!-- Dynamic Shadow -->
        <ellipse class="cc-shadow" fill="rgba(0,0,0,0.15)" cx="40" cy="76" rx="20" ry="4"/>
        
        <!-- WHEELS/TRACKS (for rolling animation) -->
        <g class="cc-robot-wheels">
          <rect fill="#2C3E50" x="18" y="68" width="18" height="10" rx="5"/>
          <rect fill="#2C3E50" x="44" y="68" width="18" height="10" rx="5"/>
          <!-- Wheel details -->
          <circle fill="#34495E" cx="23" cy="73" r="3"/>
          <circle fill="#34495E" cx="31" cy="73" r="3"/>
          <circle fill="#34495E" cx="49" cy="73" r="3"/>
          <circle fill="#34495E" cx="57" cy="73" r="3"/>
        </g>
        
        <!-- BODY -->
        <g class="cc-robot-body">
          <rect fill="#5DADE2" x="20" y="38" width="40" height="32" rx="6"/>
          <rect fill="#3498DB" x="26" y="44" width="28" height="22" rx="4"/>
          
          <!-- Chest Panel with LEDs -->
          <g class="cc-robot-leds">
            <circle class="cc-led cc-led-1" fill="#2ECC71" cx="34" cy="52" r="4">
              <animate attributeName="opacity" values="1;0.4;1" dur="0.8s" repeatCount="indefinite"/>
            </circle>
            <circle class="cc-led cc-led-2" fill="#E74C3C" cx="40" cy="52" r="4">
              <animate attributeName="opacity" values="0.4;1;0.4" dur="0.8s" repeatCount="indefinite"/>
            </circle>
            <circle class="cc-led cc-led-3" fill="#F1C40F" cx="46" cy="52" r="4">
              <animate attributeName="opacity" values="1;0.4;1" dur="0.8s" repeatCount="indefinite" begin="0.4s"/>
            </circle>
          </g>
          
          <!-- Power core -->
          <rect fill="#1ABC9C" x="36" y="58" width="8" height="6" rx="2" opacity="0.9"/>
        </g>
        
        <!-- ARMS (animatable) -->
        <g class="cc-robot-arm-l" style="transform-origin: 17px 44px;">
          <rect fill="#4A90D9" x="8" y="42" width="12" height="20" rx="4"/>
          <circle fill="#5DADE2" cx="14" cy="64" r="6"/>
          <circle fill="#3498DB" cx="14" cy="64" r="3"/>
        </g>
        <g class="cc-robot-arm-r" style="transform-origin: 63px 44px;">
          <rect fill="#4A90D9" x="60" y="42" width="12" height="20" rx="4"/>
          <circle fill="#5DADE2" cx="66" cy="64" r="6"/>
          <circle fill="#3498DB" cx="66" cy="64" r="3"/>
        </g>
        
        <!-- NECK -->
        <rect fill="#3478C2" x="34" y="30" width="12" height="10" rx="2"/>
        
        <!-- HEAD (spins during reaction) -->
        <g class="cc-robot-head" style="transform-origin: 40px 20px;">
          <rect fill="#5DADE2" x="18" y="4" width="44" height="30" rx="8"/>
          
          <!-- Face screen -->
          <rect fill="#2C3E50" x="24" y="10" width="32" height="18" rx="4"/>
          
          <!-- Eyes (LED style) -->
          <g class="cc-robot-eyes">
            <rect fill="#00D4FF" x="28" y="14" width="10" height="10" rx="2">
              <animate attributeName="fill" values="#00D4FF;#00FF88;#00D4FF" dur="2s" repeatCount="indefinite"/>
            </rect>
            <rect fill="#00D4FF" x="42" y="14" width="10" height="10" rx="2">
              <animate attributeName="fill" values="#00D4FF;#00FF88;#00D4FF" dur="2s" repeatCount="indefinite"/>
            </rect>
            <rect fill="#FFF" x="30" y="15" width="4" height="4" rx="1"/>
            <rect fill="#FFF" x="44" y="15" width="4" height="4" rx="1"/>
          </g>
          
          <!-- Antenna -->
          <line stroke="#3478C2" stroke-width="3" x1="40" y1="4" x2="40" y2="-4"/>
          <circle class="cc-robot-antenna" fill="#E74C3C" cx="40" cy="-6" r="5">
            <animate attributeName="opacity" values="1;0.2;1" dur="0.5s" repeatCount="indefinite"/>
          </circle>
          
          <!-- Side panels -->
          <rect fill="#4A90D9" x="12" y="12" width="6" height="14" rx="2"/>
          <rect fill="#4A90D9" x="62" y="12" width="6" height="14" rx="2"/>
        </g>
      </svg>`,

            // NEW CHICKEN - Replaces blob, with head-bob animation
            chicken: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" width="80" height="80" class="cc-pet-chicken">
        <!-- Dynamic Shadow -->
        <ellipse class="cc-shadow" fill="rgba(0,0,0,0.12)" cx="40" cy="76" rx="22" ry="4"/>
        
        <!-- EGG (appears during click reaction) -->
        <g class="cc-chicken-egg" style="opacity: 0;">
          <ellipse fill="#FFF8E7" cx="58" cy="72" rx="6" ry="8"/>
          <ellipse fill="#FFFDF5" cx="56" cy="69" rx="3" ry="4" opacity="0.7"/>
        </g>
        
        <!-- FEET -->
        <g class="cc-chicken-feet">
          <g class="cc-chicken-foot-l" style="transform-origin: 32px 72px;">
            <rect fill="#F39C12" x="28" y="68" width="8" height="8" rx="2"/>
            <path fill="#E67E22" d="M26,76 L30,72 L34,76 L38,72 L36,76 L32,80 L28,76 Z"/>
          </g>
          <g class="cc-chicken-foot-r" style="transform-origin: 48px 72px;">
            <rect fill="#F39C12" x="44" y="68" width="8" height="8" rx="2"/>
            <path fill="#E67E22" d="M42,76 L46,72 L50,76 L54,72 L52,76 L48,80 L44,76 Z"/>
          </g>
        </g>
        
        <!-- BODY (plump and round) -->
        <g class="cc-chicken-body">
          <ellipse fill="#FFF5E6" cx="40" cy="52" rx="24" ry="20"/>
          <ellipse fill="#FFFAF0" cx="40" cy="56" rx="16" ry="12" opacity="0.8"/>
          
          <!-- Wing Left -->
          <g class="cc-chicken-wing-l" style="transform-origin: 18px 50px;">
            <ellipse fill="#F5DEB3" cx="18" cy="50" rx="8" ry="14"/>
            <ellipse fill="#EED9B6" cx="16" cy="54" rx="5" ry="10"/>
          </g>
          
          <!-- Wing Right -->
          <g class="cc-chicken-wing-r" style="transform-origin: 62px 50px;">
            <ellipse fill="#F5DEB3" cx="62" cy="50" rx="8" ry="14"/>
            <ellipse fill="#EED9B6" cx="64" cy="54" rx="5" ry="10"/>
          </g>
          
          <!-- Tail feathers -->
          <g class="cc-chicken-tail">
            <ellipse fill="#8B4513" cx="66" cy="42" rx="6" ry="10" transform="rotate(30 66 42)"/>
            <ellipse fill="#A0522D" cx="68" cy="46" rx="5" ry="8" transform="rotate(40 68 46)"/>
            <ellipse fill="#D2691E" cx="64" cy="38" rx="4" ry="8" transform="rotate(20 64 38)"/>
          </g>
        </g>
        
        <!-- HEAD (bobs during walk) -->
        <g class="cc-chicken-head" style="transform-origin: 40px 28px;">
          <circle fill="#FFF5E6" cx="40" cy="28" r="16"/>
          
          <!-- Comb (red crown) -->
          <path fill="#E74C3C" d="M32,14 Q34,8 38,12 Q40,6 42,12 Q46,8 48,14 L48,18 L32,18 Z"/>
          
          <!-- Eyes -->
          <g class="cc-chicken-eyes">
            <circle fill="#333" cx="34" cy="26" r="4"/>
            <circle fill="#333" cx="46" cy="26" r="4"/>
            <circle fill="#FFF" cx="35" cy="25" r="1.5"/>
            <circle fill="#FFF" cx="47" cy="25" r="1.5"/>
          </g>
          
          <!-- Beak -->
          <g class="cc-chicken-beak">
            <polygon fill="#F39C12" points="40,30 48,34 40,38 32,34"/>
            <polygon fill="#E67E22" points="40,34 46,34 40,38 34,34"/>
          </g>
          
          <!-- Wattle (red dangly bit) -->
          <ellipse fill="#E74C3C" cx="40" cy="40" rx="4" ry="6"/>
        </g>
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

      /* WALKING - Base bounce (fallback) */
      .cc-pet-wrapper[data-state="walking"] .cc-pet {
        animation: cc-walk-base 0.3s ease-in-out infinite;
      }

      @keyframes cc-walk-base {
        0%, 100% { transform: translateY(0) rotate(-1deg); }
        50% { transform: translateY(-3px) rotate(1deg); }
      }

      /* ========================================
         CAT - Quadrupedal Walk Cycle
         ======================================== */
      
      /* Cat tail wag (sine wave) */
      .cc-pet-wrapper[data-state="walking"] .cc-cat-tail,
      .cc-pet-wrapper[data-state="idle"] .cc-cat-tail {
        animation: cc-cat-tail-wag 0.8s ease-in-out infinite;
      }

      @keyframes cc-cat-tail-wag {
        0%, 100% { transform: rotate(-15deg); }
        50% { transform: rotate(15deg); }
      }

      /* Cat front left leg */
      .cc-pet-wrapper[data-state="walking"] .cc-cat-leg-fl {
        animation: cc-cat-leg-front 0.4s ease-in-out infinite;
      }

      /* Cat back right leg (diagonal pair with front left) */
      .cc-pet-wrapper[data-state="walking"] .cc-cat-leg-br {
        animation: cc-cat-leg-front 0.4s ease-in-out infinite;
      }

      @keyframes cc-cat-leg-front {
        0%, 100% { transform: rotate(-15deg); }
        50% { transform: rotate(15deg); }
      }

      /* Cat front right leg */
      .cc-pet-wrapper[data-state="walking"] .cc-cat-leg-fr {
        animation: cc-cat-leg-back 0.4s ease-in-out infinite;
      }

      /* Cat back left leg (diagonal pair with front right) */
      .cc-pet-wrapper[data-state="walking"] .cc-cat-leg-bl {
        animation: cc-cat-leg-back 0.4s ease-in-out infinite;
      }

      @keyframes cc-cat-leg-back {
        0%, 100% { transform: rotate(15deg); }
        50% { transform: rotate(-15deg); }
      }

      /* Cat jump reaction (startled hop) */
      .cc-pet-wrapper[data-state="interact"] .cc-pet-cat {
        animation: cc-cat-jump 0.6s ease-out;
      }

      .cc-pet-wrapper[data-state="interact"] .cc-pet-cat .cc-shadow {
        animation: cc-shadow-shrink 0.6s ease-out;
      }

      @keyframes cc-cat-jump {
        0% { transform: translateY(0) scale(1); }
        15% { transform: translateY(0) scaleY(0.85) scaleX(1.1); }
        35% { transform: translateY(-25px) scaleY(1.15) scaleX(0.9); }
        55% { transform: translateY(-20px) scale(1); }
        75% { transform: translateY(0) scaleY(0.9) scaleX(1.05); }
        100% { transform: translateY(0) scale(1); }
      }

      @keyframes cc-shadow-shrink {
        0%, 100% { transform: scale(1); opacity: 0.15; }
        35% { transform: scale(0.5); opacity: 0.08; }
      }

      /* ========================================
         ROBOT - Mechanical Movement
         ======================================== */

      /* Robot wheel rotation during walk */
      .cc-pet-wrapper[data-state="walking"] .cc-robot-wheels circle {
        animation: cc-robot-wheel-spin 0.3s linear infinite;
      }

      @keyframes cc-robot-wheel-spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }

      /* Robot arm swing while walking */
      .cc-pet-wrapper[data-state="walking"] .cc-robot-arm-l {
        animation: cc-robot-arm 0.5s ease-in-out infinite;
      }
      .cc-pet-wrapper[data-state="walking"] .cc-robot-arm-r {
        animation: cc-robot-arm 0.5s ease-in-out infinite reverse;
      }

      @keyframes cc-robot-arm {
        0%, 100% { transform: rotate(-5deg); }
        50% { transform: rotate(5deg); }
      }

      /* Robot spin reaction (360° head spin + LED flash) */
      .cc-pet-wrapper[data-state="interact"] .cc-pet-robot .cc-robot-head {
        animation: cc-robot-head-spin 0.8s ease-in-out;
      }

      @keyframes cc-robot-head-spin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }

      /* Robot LED flash on interact */
      .cc-pet-wrapper[data-state="interact"] .cc-pet-robot .cc-led {
        animation: cc-robot-led-flash 0.15s linear infinite;
      }

      @keyframes cc-robot-led-flash {
        0%, 100% { opacity: 1; filter: brightness(2); }
        50% { opacity: 0.3; filter: brightness(1); }
      }

      /* Robot body shake (malfunction twitch) */
      .cc-pet-wrapper[data-state="interact"] .cc-pet-robot {
        animation: cc-robot-twitch 0.1s linear infinite;
      }

      @keyframes cc-robot-twitch {
        0%, 100% { transform: translateX(0); }
        25% { transform: translateX(-2px) rotate(-1deg); }
        75% { transform: translateX(2px) rotate(1deg); }
      }

      /* ========================================
         CHICKEN - Head Bob & Wing Flap
         ======================================== */

      /* Chicken head bob during walk */
      .cc-pet-wrapper[data-state="walking"] .cc-chicken-head {
        animation: cc-chicken-head-bob 0.25s ease-in-out infinite;
      }

      @keyframes cc-chicken-head-bob {
        0%, 100% { transform: translateX(0); }
        50% { transform: translateX(6px); }
      }

      /* Chicken feet stepping */
      .cc-pet-wrapper[data-state="walking"] .cc-chicken-foot-l {
        animation: cc-chicken-step 0.25s ease-in-out infinite;
      }
      .cc-pet-wrapper[data-state="walking"] .cc-chicken-foot-r {
        animation: cc-chicken-step 0.25s ease-in-out infinite 0.125s;
      }

      @keyframes cc-chicken-step {
        0%, 100% { transform: translateY(0); }
        50% { transform: translateY(-3px); }
      }

      /* Chicken wing flap reaction */
      .cc-pet-wrapper[data-state="interact"] .cc-chicken-wing-l {
        animation: cc-chicken-flap-l 0.15s ease-in-out 4;
      }
      .cc-pet-wrapper[data-state="interact"] .cc-chicken-wing-r {
        animation: cc-chicken-flap-r 0.15s ease-in-out 4;
      }

      @keyframes cc-chicken-flap-l {
        0%, 100% { transform: rotate(0deg) translateY(0); }
        50% { transform: rotate(-35deg) translateY(-8px); }
      }

      @keyframes cc-chicken-flap-r {
        0%, 100% { transform: rotate(0deg) translateY(0); }
        50% { transform: rotate(35deg) translateY(-8px); }
      }

      /* Chicken hop + egg laying */
      .cc-pet-wrapper[data-state="interact"] .cc-pet-chicken {
        animation: cc-chicken-hop 0.6s ease-out;
      }

      @keyframes cc-chicken-hop {
        0% { transform: translateY(0); }
        30% { transform: translateY(-15px); }
        50% { transform: translateY(-10px); }
        70% { transform: translateY(0); }
        85% { transform: translateY(-3px); }
        100% { transform: translateY(0); }
      }

      /* Egg appear animation */
      .cc-pet-wrapper[data-state="interact"] .cc-chicken-egg {
        animation: cc-chicken-egg-appear 1.5s ease-out forwards;
      }

      @keyframes cc-chicken-egg-appear {
        0% { opacity: 0; transform: translateY(-10px) scale(0); }
        20% { opacity: 1; transform: translateY(0) scale(1.1); }
        30% { transform: translateY(0) scale(1); }
        80% { opacity: 1; }
        100% { opacity: 0; transform: translateY(0) scale(0.8); }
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
