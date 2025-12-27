/**
 * State Machine for CodeCompanion Pet
 * States: IDLE, INTERACT, FOCUSED, SLEEPING
 */
const STATES = {
    IDLE: 'idle',
    INTERACT: 'interact',
    FOCUSED: 'focused',
    SLEEPING: 'sleeping'
};

class PetStateMachine {
    constructor(onStateChange) {
        this.state = STATES.IDLE;
        this.onStateChange = onStateChange;

        // Timers
        this.focusTimer = null;
        this.sleepTimer = null;
        this.interactTimer = null;

        // Config
        this.FOCUS_DEBOUNCE_MS = 10000;  // 10 seconds after last work event
        this.SLEEP_TIMEOUT_MS = 300000;  // 5 minutes of total inactivity
        this.INTERACT_DURATION_MS = 800; // Animation duration

        // Track if in focus mode
        this.wasInFocus = false;
    }

    /**
     * Get current state
     */
    getState() {
        return this.state;
    }

    /**
     * Transition to a new state
     */
    setState(newState) {
        if (this.state !== newState) {
            const oldState = this.state;
            this.state = newState;
            this.onStateChange(newState, oldState);
        }
    }

    /**
     * Handle pet click interaction
     */
    handleClick(isDouble = false) {
        // Remember if we were in focus mode to return to it
        if (this.state === STATES.FOCUSED) {
            this.wasInFocus = true;
        }

        // Clear any existing interact timer
        if (this.interactTimer) {
            clearTimeout(this.interactTimer);
        }

        // Transition to INTERACT
        this.setState(STATES.INTERACT);

        // Return to previous state after animation
        this.interactTimer = setTimeout(() => {
            if (this.wasInFocus) {
                this.setState(STATES.FOCUSED);
                this.wasInFocus = false;
            } else {
                this.setState(STATES.IDLE);
            }
            this.resetSleepTimer();
        }, this.INTERACT_DURATION_MS);
    }

    /**
     * Handle work activity (mousedown, keydown, mouseup)
     * Called when user is actively coding
     */
    handleWorkActivity() {
        // Don't interrupt interaction animation
        if (this.state === STATES.INTERACT) {
            return;
        }

        // Clear sleep timer - user is active
        this.clearSleepTimer();

        // Enter focus mode
        if (this.state !== STATES.FOCUSED) {
            this.setState(STATES.FOCUSED);
        }

        // Reset focus debounce timer
        this.resetFocusTimer();
    }

    /**
     * Handle general mouse movement (wakes from sleep)
     */
    handleMouseMove() {
        // Wake from sleep
        if (this.state === STATES.SLEEPING) {
            this.setState(STATES.IDLE);
            this.resetSleepTimer();
        }
    }

    /**
     * Reset the focus mode debounce timer
     */
    resetFocusTimer() {
        if (this.focusTimer) {
            clearTimeout(this.focusTimer);
        }

        this.focusTimer = setTimeout(() => {
            if (this.state === STATES.FOCUSED) {
                this.setState(STATES.IDLE);
                this.resetSleepTimer();
            }
        }, this.FOCUS_DEBOUNCE_MS);
    }

    /**
     * Reset the sleep timer
     */
    resetSleepTimer() {
        this.clearSleepTimer();

        this.sleepTimer = setTimeout(() => {
            if (this.state === STATES.IDLE) {
                this.setState(STATES.SLEEPING);
            }
        }, this.SLEEP_TIMEOUT_MS);
    }

    /**
     * Clear sleep timer
     */
    clearSleepTimer() {
        if (this.sleepTimer) {
            clearTimeout(this.sleepTimer);
            this.sleepTimer = null;
        }
    }

    /**
     * Initialize - start sleep timer
     */
    init() {
        this.setState(STATES.IDLE);
        this.resetSleepTimer();
    }

    /**
     * Cleanup timers
     */
    destroy() {
        if (this.focusTimer) clearTimeout(this.focusTimer);
        if (this.sleepTimer) clearTimeout(this.sleepTimer);
        if (this.interactTimer) clearTimeout(this.interactTimer);
    }
}

export { STATES, PetStateMachine };
