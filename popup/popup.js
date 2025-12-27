// CodeCompanion Popup Script
// Allows users to control the pet from the extension popup

document.addEventListener('DOMContentLoaded', async () => {
    const statusDot = document.getElementById('statusDot');
    const statusText = document.getElementById('statusText');
    const hiddenNotice = document.getElementById('hiddenNotice');
    const visibleControls = document.getElementById('visibleControls');
    const visibilityToggle = document.getElementById('visibilityToggle');
    const showPetBtn = document.getElementById('showPetBtn');

    // Get current tab
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // Check if we're on Scratch
    const isScratch = tab?.url?.includes('scratch.mit.edu');

    if (!isScratch) {
        statusDot.classList.remove('active');
        statusDot.classList.add('inactive');
        statusText.textContent = 'Visit scratch.mit.edu';
        hiddenNotice.style.display = 'none';
        visibleControls.style.display = 'none';
        return;
    }

    // Load current settings
    const settings = await chrome.storage.local.get(['isHidden', 'selectedPet', 'isMuted']);
    const isHidden = settings.isHidden || false;

    updateUI(isHidden);

    // Toggle visibility
    visibilityToggle.addEventListener('click', async () => {
        const willBeVisible = !visibilityToggle.classList.contains('active');
        await setVisibility(willBeVisible, tab.id);
        updateUI(!willBeVisible);
    });

    // Show pet button
    showPetBtn.addEventListener('click', async () => {
        await setVisibility(true, tab.id);
        updateUI(false);
    });

    function updateUI(isHidden) {
        if (isHidden) {
            statusDot.classList.remove('active');
            statusDot.classList.add('inactive');
            statusText.textContent = 'Pet is hidden';
            hiddenNotice.style.display = 'block';
            visibleControls.style.display = 'none';
        } else {
            statusDot.classList.remove('inactive');
            statusDot.classList.add('active');
            statusText.textContent = 'Pet is visible';
            hiddenNotice.style.display = 'none';
            visibleControls.style.display = 'block';
            visibilityToggle.classList.add('active');
        }
    }

    async function setVisibility(visible, tabId) {
        // Save to storage
        await chrome.storage.local.set({ isHidden: !visible });

        // Send message to content script
        try {
            await chrome.tabs.sendMessage(tabId, {
                action: 'toggleVisibility',
                visible: visible
            });
        } catch (error) {
            console.log('Could not reach content script, may need page refresh');
        }
    }
});
