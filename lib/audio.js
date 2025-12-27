/**
 * Audio Manager - Web Audio API based sounds (tiny footprint)
 * No external audio files needed!
 */
class AudioManager {
    constructor() {
        this.audioContext = null;
        this.isMuted = false;
    }

    /**
     * Initialize audio context (must be called after user interaction)
     */
    init() {
        if (!this.audioContext) {
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
        }
    }

    /**
     * Set mute state
     */
    setMuted(muted) {
        this.isMuted = muted;
    }

    /**
     * Play a simple tone
     * @param {number} frequency - Frequency in Hz
     * @param {number} duration - Duration in seconds
     * @param {string} type - Oscillator type (sine, square, triangle, sawtooth)
     */
    playTone(frequency, duration, type = 'sine') {
        if (this.isMuted || !this.audioContext) return;

        try {
            const oscillator = this.audioContext.createOscillator();
            const gainNode = this.audioContext.createGain();

            oscillator.connect(gainNode);
            gainNode.connect(this.audioContext.destination);

            oscillator.frequency.value = frequency;
            oscillator.type = type;

            // Fade out to avoid clicks
            gainNode.gain.setValueAtTime(0.3, this.audioContext.currentTime);
            gainNode.gain.exponentialRampToValueAtTime(0.01, this.audioContext.currentTime + duration);

            oscillator.start(this.audioContext.currentTime);
            oscillator.stop(this.audioContext.currentTime + duration);
        } catch (error) {
            console.warn('CodeCompanion: Audio playback failed', error);
        }
    }

    /**
     * Click sound - friendly chirp
     */
    playClick() {
        this.init();
        this.playTone(800, 0.1, 'sine');
        setTimeout(() => this.playTone(1000, 0.1, 'sine'), 50);
    }

    /**
     * Double-click sound - happy melody
     */
    playSpecial() {
        this.init();
        this.playTone(523, 0.1, 'sine');  // C5
        setTimeout(() => this.playTone(659, 0.1, 'sine'), 100);  // E5
        setTimeout(() => this.playTone(784, 0.15, 'sine'), 200); // G5
    }

    /**
     * Sleep sound - descending tone
     */
    playSleep() {
        this.init();
        this.playTone(400, 0.3, 'triangle');
        setTimeout(() => this.playTone(300, 0.4, 'triangle'), 200);
    }

    /**
     * Wake sound - ascending tone
     */
    playWake() {
        this.init();
        this.playTone(300, 0.15, 'triangle');
        setTimeout(() => this.playTone(450, 0.15, 'triangle'), 100);
    }
}

export default AudioManager;
