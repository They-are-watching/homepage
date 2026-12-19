// THEME FUNCTION
function toggleTheme() {
    const isLight = getComputedStyle(document.documentElement).colorScheme.includes('light');
    const nextTheme = isLight ? 'dark' : 'light';

    document.documentElement.setAttribute('data-theme', nextTheme);
    localStorage.setItem('theme', nextTheme);
}

// initial theme save
const savedTheme = localStorage.getItem('theme');
if (savedTheme) {
    document.documentElement.setAttribute('data-theme', savedTheme);
}

// SCROLLBAR STUFF YAYY
function createAsciiScrollbar(viewport, scrollbar, options = {}) {
    if (!viewport || !scrollbar) return;

    const {
        trackChar = '|',
        thumbChar = '█',
        upChar = '▲',
        downChar = '▼',
        charHeight = 14,
        stepScroll = false,
        stepSize = 28
    } = options;

    // build structure [^] [track] [v]
    scrollbar.innerHTML = `
        <span class="ascii-arrow" data-dir="-1">${upChar}</span>
        <div class="ascii-track"></div>
        <span class="ascii-arrow" data-dir="1">${downChar}</span>
    `;

    const track = scrollbar.querySelector('.ascii-track');
    const arrows = scrollbar.querySelectorAll('.ascii-arrow');

    let lastTotalRows = -1;
    let lastThumbTop = -1;
    let lastThumbSize = -1;

    function setScroll(targetTop) {
        const maxScroll = viewport.scrollHeight - viewport.clientHeight;
        let finalTop = Math.max(0, Math.min(maxScroll, targetTop));

        if (stepScroll && finalTop > 0 && finalTop < maxScroll) {
            finalTop = Math.round(finalTop / stepSize) * stepSize;
        }

        viewport.scrollTop = finalTop;
    }

    function render() {
        const { scrollTop, scrollHeight, clientHeight } = viewport;

        // hide scrollbar if content fits
        if (scrollHeight <= clientHeight) {
            scrollbar.style.visibility = 'hidden';
            return;
        }
        scrollbar.style.visibility = 'visible';

        const totalRows = Math.floor(track.clientHeight / charHeight);
        if (totalRows <= 0) return;

        const visibleRatio = clientHeight / scrollHeight;
        const thumbSize = Math.max(1, Math.round(totalRows * visibleRatio));

        const maxScroll = scrollHeight - clientHeight;
        const scrollProgress = scrollTop / maxScroll;
        const maxThumbTop = totalRows - thumbSize;
        const thumbTop = Math.round(scrollProgress * maxThumbTop);

        if (totalRows === lastTotalRows && thumbTop === lastThumbTop && thumbSize === lastThumbSize) {
            return;
        }

        lastTotalRows = totalRows;
        lastThumbTop = thumbTop;
        lastThumbSize = thumbSize;

        const topTrack = (trackChar + '\n').repeat(thumbTop);
        const thumb = (thumbChar + '\n').repeat(thumbSize).trimEnd();
        const bottomRows = totalRows - thumbTop - thumbSize;
        const bottomTrack = bottomRows > 0 ? '\n' + (trackChar + '\n').repeat(bottomRows).trimEnd() : '';

        track.innerHTML = `${topTrack}<span class="ascii-thumb">${thumb}</span>${bottomTrack}`;
    }

    if (stepScroll) {
        viewport.addEventListener('wheel', (e) => {
            e.preventDefault();
            const dir = Math.sign(e.deltaY);
            setScroll(viewport.scrollTop + dir * stepSize);
        }, { passive: false });

        viewport.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const dir = e.key === 'ArrowDown' ? 1 : -1;
                setScroll(viewport.scrollTop + dir * stepSize);
            } else if (e.key === 'PageDown' || e.key === 'PageUp') {
                e.preventDefault();
                const dir = e.key === 'PageDown' ? 1 : -1;
                setScroll(viewport.scrollTop + dir * (viewport.clientHeight * 0.8));
            }
        });

        let touchStartY = 0;
        let touchStartScroll = 0;

        viewport.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) {
                touchStartY = e.touches[0].clientY;
                touchStartScroll = viewport.scrollTop;
            }
        }, { passive: true });

        viewport.addEventListener('touchmove', (e) => {
            if (e.touches.length === 1) {
                e.preventDefault();
                const deltaY = touchStartY - e.touches[0].clientY;
                setScroll(touchStartScroll + deltaY);
            }
        }, { passive: false });
    }

    let isDragging = false;
    let dragOffsetY = 0;
    let activeTouchId = null;
    let pendingClientY = null;
    let rafId = null;

    function scrubToPosition(clientY) {
        const trackRect = track.getBoundingClientRect();
        const thumb = track.querySelector('.ascii-thumb');
        const thumbHeight = thumb ? thumb.getBoundingClientRect().height : 0;
        const scrollableTrack = trackRect.height - thumbHeight;

        if (scrollableTrack <= 0) return;

        const clickRatio = Math.max(0, Math.min(1, (clientY - trackRect.top - dragOffsetY) / scrollableTrack));
        const maxScroll = viewport.scrollHeight - viewport.clientHeight;
        setScroll(clickRatio * maxScroll);
    }

    function scheduleScrub(clientY) {
        pendingClientY = clientY;
        if (rafId !== null) return;
        rafId = requestAnimationFrame(() => {
            rafId = null;
            if (pendingClientY !== null) {
                scrubToPosition(pendingClientY);
            }
        });
    }

    function startDrag(clientY, isTouch = false) {
        isDragging = true;
        scrollbar.classList.add('is-dragging');
        viewport.focus({ preventScroll: true });

        const thumb = track.querySelector('.ascii-thumb');
        if (thumb) {
            const thumbRect = thumb.getBoundingClientRect();
            const hitPadding = isTouch ? 16 : 0;
            const hitThumb = clientY >= thumbRect.top - hitPadding && clientY <= thumbRect.bottom + hitPadding;

            if (hitThumb) {
                dragOffsetY = clientY - thumbRect.top;
            } else {
                dragOffsetY = thumbRect.height / 2;
                scrubToPosition(clientY);
            }
        } else {
            dragOffsetY = 0;
            scrubToPosition(clientY);
        }
    }

    function endDrag() {
        if (isDragging) {
            isDragging = false;
            activeTouchId = null;
            pendingClientY = null;
            if (rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            scrollbar.classList.remove('is-dragging');
        }
    }

    track.addEventListener('mousedown', (e) => startDrag(e.clientY, false));
    window.addEventListener('mousemove', (e) => {
        if (isDragging && activeTouchId === null) scheduleScrub(e.clientY);
    });
    window.addEventListener('mouseup', endDrag);

    track.addEventListener('touchstart', (e) => {
        if (e.changedTouches.length > 0 && activeTouchId === null) {
            e.preventDefault();
            const touch = e.changedTouches[0];
            activeTouchId = touch.identifier;
            startDrag(touch.clientY, true);
        }
    }, { passive: false });

    window.addEventListener('touchmove', (e) => {
        if (!isDragging || activeTouchId === null) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
            if (e.changedTouches[i].identifier === activeTouchId) {
                e.preventDefault();
                scheduleScrub(e.changedTouches[i].clientY);
                break;
            }
        }
    }, { passive: false });

    window.addEventListener('touchend', (e) => {
        if (activeTouchId === null) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
            if (e.changedTouches[i].identifier === activeTouchId) {
                endDrag();
                break;
            }
        }
    });

    window.addEventListener('touchcancel', endDrag);

    arrows.forEach((arrow) => {
        let holdInterval = null;
        const dir = Number(arrow.dataset.dir);

        const step = () => setScroll(viewport.scrollTop + dir * stepSize);

        const startHold = (e) => {
            if (e.type === 'touchstart') e.preventDefault();
            viewport.focus({ preventScroll: true });
            step();
            holdInterval = setInterval(step, 60);
        };

        const stopHold = () => clearInterval(holdInterval);

        arrow.addEventListener('mousedown', startHold);
        arrow.addEventListener('mouseup', stopHold);
        arrow.addEventListener('mouseleave', stopHold);

        arrow.addEventListener('touchstart', startHold, { passive: false });
        arrow.addEventListener('touchend', stopHold);
        arrow.addEventListener('touchcancel', stopHold);
    });

    viewport.focus({ preventScroll: true });

    viewport.addEventListener('scroll', render);
    window.addEventListener('resize', render);
    new ResizeObserver(render).observe(viewport);

    render();
}

// MAKE THE SCROLLBARASKLJHAS
createAsciiScrollbar(
    document.getElementById('scroll-viewport'),
    document.getElementById('ascii-scrollbar'),
    {
        stepScroll: true,
        stepSize: 28
    }
);

// with a buncha emojis in his mouth
const EMOJI_CACHE_KEY = 'custom_emoji_ext_cache';
const emojiExtCache = JSON.parse(sessionStorage.getItem(EMOJI_CACHE_KEY) || '{}');
const EMOJI_SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'CODE', 'PRE', 'NOSCRIPT']);


const KNOWN_EMOJIS = [
    'happy'
];

// ideas for later emojis: 'sad', 'party', 'fire', 'heart', 'cool', 'laugh', 'cry', 'star', 'eye'

// matches :name followed by any combination/order of *scale, #hex-or-theme-var, and !
const EMOJI_REGEX = /:([a-zA-Z0-9_-]+)((?:\*[0-9]*\.?[0-9]+|#[a-zA-Z0-9_-]+|!)*):/g;

function saveEmojiExt(name, ext) {
    emojiExtCache[name] = ext;
    sessionStorage.setItem(EMOJI_CACHE_KEY, JSON.stringify(emojiExtCache));
}

function parseModifiers(modString = '') {
    const scaleMatch = modString.match(/\*([0-9]*\.?[0-9]+)/);
    const colorMatch = modString.match(/#([a-zA-Z0-9_-]+)/);
    const isStatic = modString.includes('!');

    let color = null;
    if (colorMatch) {
        const token = colorMatch[1];
        const isHex = /^[0-9a-fA-F]{3,4}$|^[0-9a-fA-F]{6}$|^[0-9a-fA-F]{8}$/.test(token);
        color = isHex ? `#${token}` : `var(--${token})`;
    }

    return {
        scale: scaleMatch ? parseFloat(scaleMatch[1]) : 1.25,
        color,
        isStatic
    };
}

function getClosestEmoji(input) {
    let bestMatch = null;
    let bestScore = Infinity;

    for (const candidate of KNOWN_EMOJIS) {
        if (candidate === input) continue;

        const dp = Array.from({ length: input.length + 1 }, (_, i) => [i]);
        for (let j = 1; j <= candidate.length; j++) dp[0][j] = j;

        for (let i = 1; i <= input.length; i++) {
            for (let j = 1; j <= candidate.length; j++) {
                const cost = input[i - 1].toLowerCase() === candidate[j - 1].toLowerCase() ? 0 : 1;
                dp[i][j] = Math.min(
                    dp[i - 1][j] + 1,
                    dp[i][j - 1] + 1,
                    dp[i - 1][j - 1] + cost
                );
            }
        }

        const dist = dp[input.length][candidate.length];
        if (dist < bestScore) {
            bestScore = dist;
            bestMatch = candidate;
        }
    }

    return bestMatch && bestScore <= Math.max(2, Math.floor(input.length / 2) + 1)
        ? bestMatch
        : null;
}

function createEmojiNode(fullMatch, name, modString) {
    const { scale, color, isStatic } = parseModifiers(modString);

    const wrapper = document.createElement('span');
    wrapper.className = 'emoji-wrapper';

    const textLayer = document.createElement('span');
    textLayer.className = 'emoji-text';
    textLayer.textContent = fullMatch;

    const tooltip = document.createElement('span');
    tooltip.className = 'emoji-tooltip';
    tooltip.setAttribute('aria-hidden', 'true');
    tooltip.textContent = `:${name}:`;

    // render static emojis as <img>; monochrome/tinted emojis as CSS-masked <span>
    const visual = isStatic ? document.createElement('img') : document.createElement('span');
    visual.setAttribute('aria-hidden', 'true');
    visual.className = isStatic ? 'custom-emoji static' : 'custom-emoji is-masked';

    if (isStatic) {
        visual.alt = '';
        visual.draggable = false;
    } else if (color) {
        visual.style.setProperty('--emoji-color', color);
    }

    wrapper.append(textLayer, visual, tooltip);

    wrapper.addEventListener('mouseenter', () => {
        const rect = wrapper.getBoundingClientRect();
        const scrollViewport = wrapper.closest('.scroll-viewport');
        const bounds = scrollViewport
            ? scrollViewport.getBoundingClientRect()
            : { top: 0, left: 0, right: window.innerWidth };

        wrapper.classList.toggle('flip-down', rect.top - bounds.top < 45);

        tooltip.style.setProperty('--tooltip-shift', '0px');
        const tipRect = tooltip.getBoundingClientRect();
        const pad = 8;

        let shift = 0;
        if (tipRect.left < bounds.left + pad) {
            shift = bounds.left + pad - tipRect.left;
        } else if (tipRect.right > bounds.right - pad) {
            shift = bounds.right - pad - tipRect.right;
        }

        tooltip.style.setProperty('--tooltip-shift', `${shift}px`);
    });

    const applySprite = (src, naturalWidth, naturalHeight) => {
        if (!naturalWidth || !naturalHeight) return;

        const fontSize = parseFloat(getComputedStyle(wrapper).fontSize) || 16;
        const targetHeight = fontSize * scale;
        const aspectRatio = naturalWidth / naturalHeight;

        visual.style.height = `${targetHeight}px`;
        visual.style.width = `${targetHeight * aspectRatio}px`;

        if (isStatic) {
            visual.src = src;
            return;
        }

        visual.style.webkitMaskImage = `url("${src}")`;
        visual.style.maskImage = `url("${src}")`;
    };

    const loadSrc = (src, onSuccess, onError) => {
        if (isStatic) {
            visual.onload = () => onSuccess(src, visual.naturalWidth, visual.naturalHeight);
            visual.onerror = onError;
            visual.src = src;
        } else {
            const loader = new Image();
            loader.onload = () => onSuccess(src, loader.naturalWidth, loader.naturalHeight);
            loader.onerror = onError;
            loader.src = src;
        }
    };

    const fallbackToUndefined = () => {
        saveEmojiExt(name, 'undefined');
        wrapper.classList.add('is-undefined');

        const suggestion = getClosestEmoji(name);
        tooltip.textContent = suggestion
            ? `:${name}: wasnt found. did you mean :${suggestion}:?`
            : `:${name}: wasnt found.`;

        loadSrc('img/emoji/undefined.gif', (src, w, h) => applySprite(src, w, h), null);
    };

    const cachedExt = emojiExtCache[name];

    if (cachedExt === 'undefined') {
        fallbackToUndefined();
    } else if (cachedExt) {
        loadSrc(
            `img/emoji/${name}.${cachedExt}`,
            (src, w, h) => applySprite(src, w, h),
            fallbackToUndefined
        );
    } else {
        loadSrc(
            `img/emoji/${name}.gif`,
            (src, w, h) => {
                saveEmojiExt(name, 'gif');
                applySprite(src, w, h);
            },
            () => {
                loadSrc(
                    `img/emoji/${name}.png`,
                    (src, w, h) => {
                        saveEmojiExt(name, 'png');
                        applySprite(src, w, h);
                    },
                    fallbackToUndefined
                );
            }
        );
    }

    return wrapper;
}

function parseEmojisInNode(rootNode) {
    if (rootNode.nodeType === Node.ELEMENT_NODE && rootNode.closest?.('.emoji-wrapper')) return;
    if (rootNode.nodeType === Node.TEXT_NODE && rootNode.parentElement?.closest?.('.emoji-wrapper')) return;

    const textNodes = [];
    if (rootNode.nodeType === Node.TEXT_NODE) {
        if (!EMOJI_SKIP_TAGS.has(rootNode.parentElement?.tagName)) {
            textNodes.push(rootNode);
        }
    } else if (rootNode.nodeType === Node.ELEMENT_NODE && !EMOJI_SKIP_TAGS.has(rootNode.tagName)) {
        const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT, {
            acceptNode: (node) => {
                const parent = node.parentElement;
                if (!parent || EMOJI_SKIP_TAGS.has(parent.tagName) || parent.closest('.emoji-wrapper')) {
                    return NodeFilter.FILTER_REJECT;
                }
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        let current;
        while ((current = walker.nextNode())) textNodes.push(current);
    }

    for (const node of textNodes) {
        const text = node.nodeValue;
        EMOJI_REGEX.lastIndex = 0;
        if (!EMOJI_REGEX.test(text)) continue;

        EMOJI_REGEX.lastIndex = 0;
        const frag = document.createDocumentFragment();
        let lastIndex = 0;
        let match;

        while ((match = EMOJI_REGEX.exec(text)) !== null) {
            if (match.index > lastIndex) {
                frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
            }
            const [fullMatch, name, modString] = match;
            frag.appendChild(createEmojiNode(fullMatch, name, modString));
            lastIndex = match.index + fullMatch.length;
        }

        if (lastIndex < text.length) {
            frag.appendChild(document.createTextNode(text.slice(lastIndex)));
        }

        node.replaceWith(frag);
    }
}

parseEmojisInNode(document.body);

const emojiDomObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
        if (m.type === 'characterData') {
            parseEmojisInNode(m.target);
        } else if (m.type === 'childList') {
            m.addedNodes.forEach((node) => parseEmojisInNode(node));
        }
    }
});

emojiDomObserver.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true
});

// EYES EVERYWHERE
(async function initHomepageEyes() {
    const EYE_MAX_LIFESPAN_MS = 35000;
    const EYE_MIN_LIFESPAN_MS = 15000;
    const EYE_MAX_PER_ZONE = 40;
    const EYE_SIZE = 125;
    const EYE_EDGE_PADDING = 1;
    const EYE_GAP = 28;
    const EYE_HOLD_DELAY_MS = 180;
    const EYE_DONT_DELAY_MS = 5000;
    const EYE_BLINK_CONFIG = {
        enabled: true,
        minDelayMs: 2200,
        maxDelayMs: 5200,
        closeMs: 1250,
        closedMs: 500,
        openMs: 1000,
        samplesScale: 1
    };
    const EYE_SYNC_BLINK_MS = EYE_BLINK_CONFIG.closeMs + EYE_BLINK_CONFIG.closedMs + EYE_BLINK_CONFIG.openMs + 100;

    const { loadEyeLibrary } = await import('./lib/leyeb/index.js');

    const zones = [...document.querySelectorAll('.eye-zone')].map(element => ({
        element,
        system: null,
        eyes: new Map()
    }));

    if (!zones.length) return;

    const pointer = {
        x: window.innerWidth / 2,
        y: window.innerHeight / 2
    };

    let dontActive = false;
    let dontBlinkTimer = null;
    let dontResumeTimer = null;
    let activeEyePress = null;
    let suppressNextClick = false;

    function randomBetween(min, max) {
        return min + Math.random() * (max - min);
    }

    function biasedRandom(min, max) {
        const value = (Math.random() + Math.random() + Math.random()) / 3;
        return min + value * (max - min);
    }

    function getZonePointer(zone) {
        const rect = zone.element.getBoundingClientRect();

        return {
            x: pointer.x - rect.left,
            y: pointer.y - rect.top
        };
    }

    function getEntries(zone, includeExpiring = false) {
        for (const [id, entry] of zone.eyes) {
            if (entry.eye.destroyed) {
                clearTimeout(entry.expiryTimer);
                zone.eyes.delete(id);
            }
        }

        return [...zone.eyes.values()].filter(entry =>
            !entry.eye.destroyed && (includeExpiring || !entry.expiring)
        );
    }

    function getAllEntries() {
        return zones.flatMap(zone => getEntries(zone));
    }

    function getZoneCapacity(zone) {
        const rect = zone.element.getBoundingClientRect();
        const availableWidth = rect.width - EYE_EDGE_PADDING * 2;
        const availableHeight = rect.height - EYE_EDGE_PADDING * 2;

        if (availableWidth < EYE_SIZE || availableHeight < EYE_SIZE) return 0;

        const columns = Math.max(1, Math.floor(availableWidth / (EYE_SIZE + EYE_GAP)));
        const rows = Math.max(1, Math.floor(availableHeight / (EYE_SIZE + EYE_GAP)));

        return Math.min(EYE_MAX_PER_ZONE, columns * rows);
    }

    function findSpawnPosition(zone, size) {
        const rect = zone.element.getBoundingClientRect();
        const padding = size / 2 + EYE_EDGE_PADDING;

        const minX = padding;
        const maxX = rect.width - padding;
        const minY = padding;
        const maxY = rect.height - padding;

        if (maxX < minX || maxY < minY) return null;

        const existing = getEntries(zone, true);

        for (let attempt = 0; attempt < 24; attempt += 1) {
            const position = {
                x: biasedRandom(minX, maxX),
                y: biasedRandom(minY, maxY)
            };

            const hasSpace = existing.every(entry => {
                const frame = entry.eye.frame;
                const other = frame.position ?? frame;
                const minimumDistance = (size + frame.size) * 0.65 + EYE_GAP * 0.2;

                return Math.hypot(position.x - other.x, position.y - other.y) >= minimumDistance;
            });

            if (hasSpace) return position;
        }

        return null;
    }

    function expireEye(entry) {
        if (entry.expiring || entry.eye.destroyed) return;

        entry.expiring = true;
        clearTimeout(entry.expiryTimer);
        entry.eye.despawn();
    }

    function setEyeForward(entry) {
        const frame = entry.eye.frame;
        const position = frame.position ?? frame;

        entry.eye.lookAt({ x: position.x, y: position.y });
    }

    function spawnEye(zone, kind = 'click') {
        if (!zone.system) return null;

        const existing = getEntries(zone, true);
        if (existing.length >= EYE_MAX_PER_ZONE) return null;

        const size = randomBetween(EYE_SIZE - 8, EYE_SIZE + 8);
        const position = findSpawnPosition(zone, size);

        if (!position) return null;

        const eye = zone.system.spawn({
            position,
            size,
            seed: Math.floor(Math.random() * 2147483647),
            spawnSpeed: 1.5
        });

        const node = zone.system.renderer.elements.get(eye.id);

        if (!node) {
            eye.destroy();
            return null;
        }

        const minLifespan = Math.min(EYE_MIN_LIFESPAN_MS, EYE_MAX_LIFESPAN_MS);
        const lifespan = randomBetween(minLifespan, EYE_MAX_LIFESPAN_MS);

        const entry = {
            eye,
            node,
            kind,
            spawnedAt: performance.now(),
            expiring: false,
            expiryTimer: null
        };

        zone.eyes.set(eye.id, entry);
        entry.expiryTimer = window.setTimeout(() => expireEye(entry), lifespan);

        if (dontActive) {
            if (typeof eye.pauseBlinking === 'function') {
                eye.pauseBlinking();
                setEyeForward(entry);
            }
        } else {
            eye.lookAt(getZonePointer(zone));
        }

        return entry;
    }

    function updateEyeTargets() {
        if (dontActive) return;

        for (const zone of zones) {
            for (const entry of getEntries(zone)) {
                entry.eye.lookAt(getZonePointer(zone));
            }
        }
    }

    function chooseClickZone() {
        const available = zones.filter(zone =>
            getZoneCapacity(zone) > getEntries(zone, true).length
        );

        if (!available.length) return null;

        return available[Math.floor(Math.random() * available.length)];
    }

    function findEyeAt(x, y) {
        for (const entry of getAllEntries()) {
            const rect = entry.node.getBoundingClientRect();

            if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
                return entry;
            }
        }

        return null;
    }

    function handlePointerDown(event) {
        if (activeEyePress) return;

        const entry = findEyeAt(event.clientX, event.clientY);
        if (!entry) return;

        activeEyePress = {
            entry,
            pointerId: event.pointerId,
            held: false,
            timer: window.setTimeout(() => {
                if (!activeEyePress || activeEyePress.entry !== entry || entry.eye.destroyed) return;

                activeEyePress.held = true;
                entry.eye.close();
            }, EYE_HOLD_DELAY_MS)
        };
    }

    function finishEyePress(event, cancelled = false) {
        if (!activeEyePress || activeEyePress.pointerId !== event.pointerId) return;

        const press = activeEyePress;
        activeEyePress = null;

        clearTimeout(press.timer);

        if (!press.entry.eye.destroyed && !press.entry.expiring) {
            if (press.held) {
                press.entry.eye.open();
            } else if (!cancelled) {
                press.entry.eye.blink();
            }
        }

        suppressNextClick = !cancelled;

        window.setTimeout(() => {
            suppressNextClick = false;
        }, 0);
    }

    function startDontSequence() {
        clearTimeout(dontBlinkTimer);
        clearTimeout(dontResumeTimer);

        dontActive = true;

        const entries = getAllEntries();
        const supportsPause = entries.every(entry =>
            typeof entry.eye.pauseBlinking === 'function'
        );

        if (!supportsPause) {
            console.error('The eye library is outdated. I\'ve got absolutely no idea how you managed to do this, but it is outdated indeed.');
            dontActive = false;
            return;
        }

        entries.forEach(entry => {
            entry.eye.pauseBlinking();
            setEyeForward(entry);
        });

        dontBlinkTimer = window.setTimeout(() => {
            getAllEntries().forEach(entry => entry.eye.blink());

            dontResumeTimer = window.setTimeout(() => {
                zones.forEach(zone => {
                    getEntries(zone).forEach(entry => {
                        entry.eye.resumeBlinking();
                        entry.eye.lookAt(getZonePointer(zone));
                    });
                });

                dontActive = false;
                updateEyeTargets();
            }, EYE_SYNC_BLINK_MS);
        }, EYE_DONT_DELAY_MS);
    }

    function handlePageClick(event) {
        const target = event.target instanceof Element
            ? event.target
            : event.target?.parentElement;

        if (target?.closest('.dont')) {
            startDontSequence();
            return;
        }

        if (suppressNextClick) {
            suppressNextClick = false;
            return;
        }

        if (event.button !== 0) return;

        const zone = chooseClickZone();
        if (zone) spawnEye(zone, 'click');
    }

    await Promise.all(zones.map(async zone => {
        zone.system = await loadEyeLibrary({
            container: zone.element,
            autoStart: true,
            pauseWhenHidden: true,
            rendererOptions: { className: 'homepage-eye' },
            blinking: EYE_BLINK_CONFIG
        });

        const apiCheck = zone.system.EyeFactory.spawn({ size: 1 });

        if (typeof apiCheck.pauseBlinking !== 'function' || typeof apiCheck.resumeBlinking !== 'function') {
            zone.system.destroy();
            throw new Error('The eye library is outdated. I\'ve got absolutely no idea how you managed to do this, but it is outdated indeed.');
        }
    }));

    window.addEventListener('pointermove', event => {
        pointer.x = event.clientX;
        pointer.y = event.clientY;
        updateEyeTargets();
    }, { passive: true });

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('pointerup', event => finishEyePress(event), true);
    document.addEventListener('pointercancel', event => finishEyePress(event, true), true);
    document.addEventListener('click', handlePageClick);
})().catch(error => {
    console.error('Could not start up the homepage eye system:', error);
});

// such menu, very wow
(function initSelectionHover() {
    document.querySelectorAll('.top-center-content > p').forEach(item => {
        const rotation = Math.random() * 24 - 12;
        item.style.setProperty('--hover-tilt', `${rotation}deg`);
    });
})();

// whatever this is really trying to fix atp
(function initMainSquareShadow() {
    const container = document.querySelector('.main-container');
    if (!container) return;

    const SHADOW_SPACING = 29;
    const SHADOW_SIZE = 80;
    const ROTATION_DURATION = 2.4;

    const layer = document.createElement('div');
    layer.className = 'main-shadow-layer';
    layer.setAttribute('aria-hidden', 'true');

    document.body.prepend(layer);

    function randomBetween(min, max) {
        return min + Math.random() * (max - min);
    }

    function createSquare(centerX, centerY) {
        const square = document.createElement('span');
        const size = randomBetween(SHADOW_SIZE - 1, SHADOW_SIZE + 1);

        square.className = 'main-shadow-square';
        square.style.width = `${size}px`;
        square.style.height = `${size}px`;

        const rotation = Math.floor(Math.random() * 12) * 30;
        square.style.setProperty('--start-rotation', `${rotation}deg`);
        square.style.setProperty(
            '--rotation-delay',
            `-${randomBetween(0, ROTATION_DURATION)}s`
        );

        square.style.left = `${centerX}px`;
        square.style.top = `${centerY}px`;

        layer.appendChild(square);
    }


    function rebuild() {
        layer.replaceChildren();

        const rect = container.getBoundingClientRect();
        const bodyRect = document.body.getBoundingClientRect();

        const left = rect.left - bodyRect.left;
        const top = rect.top - bodyRect.top;
        const right = rect.right - bodyRect.left;
        const bottom = rect.bottom - bodyRect.top;

        const CENTER_OFFSET = -14;

        const minX = left - CENTER_OFFSET;
        const maxX = right + CENTER_OFFSET;
        const minY = top - CENTER_OFFSET;
        const maxY = bottom + CENTER_OFFSET;

        for (let x = minX; x <= maxX; x += SHADOW_SPACING) {
            createSquare(x, minY);
            createSquare(x, maxY);
        }

        for (let y = minY + SHADOW_SPACING; y <= maxY - SHADOW_SPACING; y += SHADOW_SPACING) {
            createSquare(minX, y);
            createSquare(maxX, y);
        }
    }

    rebuild();

    new ResizeObserver(rebuild).observe(container);
    window.addEventListener('resize', rebuild);
})();

// sick asf tiling behind menu cuz i can and WILL make it
(function initMainTiles() {
    const container = document.querySelector('.main-container');
    if (!container) return;

    const TILE_SIZE = 50;
    const TILE_GAP = 14;
    const TILE_PITCH = TILE_SIZE + TILE_GAP;

    // distortion n depth config
    const DISTORTION_RADIUS = 250;
    const BULGE_DEPTH = 100;          // depth of the pit in px (negative for an outward bulge)
    const BULGE_SHARPNESS = 2.5;     // steepness of drop (1.0 = broad bowl, 3.5 = sharp pinpoint pit)
    const CAMERA_FOCAL = 320;        // perspective intensity (lower = more foreshortening)

    const angle = Math.random() * 4 - 2;
    const radians = angle * Math.PI / 180;

    const layer = document.createElement('div');
    layer.className = 'main-tile-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.setProperty('--main-tile-angle', `${angle}deg`);

    container.prepend(layer);

    const tiles = [];
    let pendingPointer = null;
    let pointerFrame = null;

    function rebuild() {
        layer.replaceChildren();
        tiles.length = 0;

        const columns = Math.ceil(layer.clientWidth / TILE_PITCH) + 2;
        const rows = Math.ceil(layer.clientHeight / TILE_PITCH) + 2;

        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < columns; col++) {
                const tile = document.createElement('div');
                tile.className = 'main-tile';
                tile.style.transformOrigin = '0 0';

                const face = document.createElement('div');
                face.className = 'main-tile-face';

                const left = col * TILE_PITCH;
                const top = row * TILE_PITCH;

                tile.style.left = `${left}px`;
                tile.style.top = `${top}px`;

                tile.appendChild(face);
                layer.appendChild(tile);

                tiles.push({
                    element: tile,
                    face,
                    left,
                    top,
                    cx: left + TILE_SIZE / 2,
                    cy: top + TILE_SIZE / 2
                });
            }
        }
    }

    function getLayerPointer(event) {
        const rect = layer.getBoundingClientRect();
        const dx = event.clientX - (rect.left + rect.width / 2);
        const dy = event.clientY - (rect.top + rect.height / 2);

        return {
            x: Math.cos(radians) * dx + Math.sin(radians) * dy + layer.clientWidth / 2,
            y: -Math.sin(radians) * dx + Math.cos(radians) * dy + layer.clientHeight / 2
        };
    }

    function projectCorner(worldX, worldY, px, py) {
        const dx = worldX - px;
        const dy = worldY - py;
        const dist = Math.hypot(dx, dy);

        if (dist >= DISTORTION_RADIUS) {
            return { x: 0, y: 0, z: 0 };
        }

        const t = dist / DISTORTION_RADIUS;
        const smooth = 1 - t * t * (3 - 2 * t);
        const profile = Math.pow(smooth, BULGE_SHARPNESS);

        const z = BULGE_DEPTH * profile;

        const perspectiveScale = CAMERA_FOCAL / (CAMERA_FOCAL + z);

        const projectedX = px + dx * perspectiveScale;
        const projectedY = py + dy * perspectiveScale;

        return {
            x: projectedX - worldX,
            y: projectedY - worldY,
            z
        };
    }

    function computeCornerWarpMatrix(s, c0, c1, c2, c3) {
        const x0 = c0.x, y0 = c0.y;
        const x1 = s + c1.x, y1 = c1.y;
        const x2 = s + c2.x, y2 = s + c2.y;
        const x3 = c3.x, y3 = s + c3.y;

        const dx1 = x1 - x2, dy1 = y1 - y2;
        const dx2 = x3 - x2, dy2 = y3 - y2;
        const dx3 = x0 - x1 + x2 - x3;
        const dy3 = y0 - y1 + y2 - y3;

        const det = dx1 * dy2 - dx2 * dy1;
        if (Math.abs(det) < 1e-6) return 'none';

        const g = (dx3 * dy2 - dx2 * dy3) / det;
        const h = (dx1 * dy3 - dx3 * dy1) / det;

        const a = (x1 - x0 + g * x1) / s;
        const d = (y1 - y0 + g * y1) / s;
        const b = (x3 - x0 + h * x3) / s;
        const e = (y3 - y0 + h * y3) / s;
        const c = x0;
        const f = y0;

        const gScaled = g / s;
        const hScaled = h / s;

        return `matrix3d(${a.toFixed(5)}, ${d.toFixed(5)}, 0, ${gScaled.toFixed(7)}, ` +
            `${b.toFixed(5)}, ${e.toFixed(5)}, 0, ${hScaled.toFixed(7)}, ` +
            `0, 0, 1, 0, ` +
            `${c.toFixed(3)}, ${f.toFixed(3)}, 0, 1)`;
    }

    function distort(pointer) {
        const activeRadius = DISTORTION_RADIUS + TILE_SIZE * 1.5;

        for (const tile of tiles) {
            if (!pointer) {
                tile.element.style.transform = '';
                tile.face.style.filter = '';
                continue;
            }

            const distToCenter = Math.hypot(tile.cx - pointer.x, tile.cy - pointer.y);

            if (distToCenter > activeRadius) {
                if (tile.element.style.transform !== '') {
                    tile.element.style.transform = '';
                    tile.face.style.filter = '';
                }
                continue;
            }

            const tl = projectCorner(tile.left, tile.top, pointer.x, pointer.y);
            const tr = projectCorner(tile.left + TILE_SIZE, tile.top, pointer.x, pointer.y);
            const br = projectCorner(tile.left + TILE_SIZE, tile.top + TILE_SIZE, pointer.x, pointer.y);
            const bl = projectCorner(tile.left, tile.top + TILE_SIZE, pointer.x, pointer.y);

            tile.element.style.transform = computeCornerWarpMatrix(TILE_SIZE, tl, tr, br, bl);
        }
    }

    container.addEventListener('pointermove', event => {
        if (event.pointerType === 'touch') return;

        pendingPointer = getLayerPointer(event);

        if (!pointerFrame) {
            pointerFrame = requestAnimationFrame(() => {
                pointerFrame = null;
                distort(pendingPointer);
            });
        }
    });

    container.addEventListener('pointerleave', () => {
        pendingPointer = null;

        if (pointerFrame) {
            cancelAnimationFrame(pointerFrame);
            pointerFrame = null;
        }

        distort(null);
    });

    rebuild();
    new ResizeObserver(rebuild).observe(container);
})();