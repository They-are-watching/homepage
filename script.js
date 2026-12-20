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
    const EYE_DONT_DELAY_MS = 15000;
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

    const SHADOW_SPACING = 25;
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

// dynamic accenting for other pages cuz im a lazy bum and dont wanna do ts for EVRY PAGE
const PAGE_ACCENTS = {
    'projects': '#ff7b72',
    'blog': '#79c0ff',
    'shareables': '#7ee787',
    'ideas': '#d2a8ff',
    'social': '#ffa657'
};

function getMutedHex(hex, factor = 0.65) {
    const clean = hex.replace('#', '');
    const num = parseInt(clean, 16);
    const r = Math.round(((num >> 16) & 255) * factor);
    const g = Math.round(((num >> 8) & 255) * factor);
    const b = Math.round((num & 255) * factor);
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

function resolveAccentKey(textOrPath) {
    const normalized = textOrPath.toLowerCase();
    return Object.keys(PAGE_ACCENTS).find(key => normalized.includes(key)) || null;
}

function applyAccentTheme(hex) {
    if (!hex) return;
    const root = document.documentElement;
    root.style.setProperty('--accent', hex);
    root.style.setProperty('--accent-muted', getMutedHex(hex));
}

let isRainbowMode = false;

function resetAccentTheme() {
    if (isRainbowMode) return;
    const root = document.documentElement;
    const pageKey = resolveAccentKey(window.location.pathname);
    if (pageKey) {
        applyAccentTheme(PAGE_ACCENTS[pageKey]);
    } else {
        root.style.removeProperty('--accent');
        root.style.removeProperty('--accent-muted');
    }
}


resetAccentTheme();

// menu option animations :DDD
const MENU_FONT_PROCEDURES = {
    projects: {
        finalFont: "'Silkscreen', 'Courier New', monospace",
        async enter({ chars, finalFont, isCancelled, sleep }) {
            const BLOCK_SIZES = [8, 6, 4, 2];
            const STEP_MS = 45;
            const STAGGER_MS = 35;

            chars.forEach((ch) => {
                ch.style.fontFamily = finalFont;
                const w = ch.offsetWidth;
                const h = ch.offsetHeight;
                ch.style.width = `${w}px`;
                ch.style.height = `${h}px`;
                ch.style.verticalAlign = 'bottom';
            });

            const tasks = chars.map(async (ch, idx) => {
                await sleep(idx * STAGGER_MS);
                if (isCancelled()) return;

                const charText = ch.textContent;
                if (charText === ' ') return;

                const width = ch.offsetWidth;
                const height = ch.offsetHeight;
                if (width <= 0 || height <= 0) return;

                const computed = getComputedStyle(ch);
                const fontSize = parseFloat(computed.fontSize) || 16;

                const srcCanvas = document.createElement('canvas');
                srcCanvas.width = width;
                srcCanvas.height = height;
                const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
                srcCtx.fillStyle = '#ffffff';
                srcCtx.font = `${computed.fontWeight} ${fontSize}px ${finalFont}`;
                srcCtx.textAlign = 'center';
                srcCtx.textBaseline = 'middle';
                srcCtx.fillText(charText, width / 2, height / 2);
                const srcData = srcCtx.getImageData(0, 0, width, height).data;

                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                canvas.style.width = `${width}px`;
                canvas.style.height = `${height}px`;
                canvas.className = 'pixel-char-canvas';

                const ctx = canvas.getContext('2d');
                ctx.imageSmoothingEnabled = false;

                ch.textContent = '';
                ch.appendChild(canvas);

                for (const block of BLOCK_SIZES) {
                    if (isCancelled()) return;

                    ctx.clearRect(0, 0, width, height);
                    ctx.fillStyle = getComputedStyle(ch).color;

                    for (let y = 0; y < height; y += block) {
                        const sampleY = Math.min(height - 1, Math.floor(y + block * 0.5));
                        for (let x = 0; x < width; x += block) {
                            const sampleX = Math.min(width - 1, Math.floor(x + block * 0.5));
                            const alpha = srcData[(sampleY * width + sampleX) * 4 + 3];

                            if (alpha > 110) {
                                ctx.fillRect(x, y, block, block);
                            }
                        }
                    }

                    await sleep(STEP_MS);
                }

                if (!isCancelled()) {
                    ch.textContent = charText;
                }
            });

            await Promise.all(tasks);
        }
    },

    blog: {
        finalFont: "'Times New Roman', Times, Georgia, serif",
        async enter({ chars, finalFont, isCancelled, sleep }) {
            chars.forEach((ch) => {
                ch.style.fontFamily = finalFont;
                const w = ch.offsetWidth;
                const h = ch.offsetHeight;
                ch.style.width = `${w}px`;
                ch.style.height = `${h}px`;
            });

            const tasks = chars.map(async (ch, idx) => {
                await sleep(idx * 24);
                if (isCancelled()) return;

                if (ch.textContent === ' ') return;

                ch.style.transition = 'none';
                ch.style.transformOrigin = 'center center';
                ch.style.transform = 'scaleX(10) scaleY(0.55)';

                void ch.offsetWidth;

                if (isCancelled()) return;
                ch.style.transition = 'transform 620ms cubic-bezier(0.22, 1.85, 0.36, 1)';
                ch.style.transform = 'scaleX(1) scaleY(1)';
            });

            await Promise.all(tasks);
        }
    },

    shareables: {
        finalFont: "'Trebuchet MS', Verdana, sans-serif",
        async enter({ chars, finalFont, isCancelled, sleep }) {
            const ROULETTE_STAGES = [
                {
                    font: "'UnifrakturMaguntia', serif",
                    map: (c) => c
                },
                {
                    font: "monospace",
                    map: (c) => ({
                        a: 'ᔑ', b: 'ʖ', c: 'ᓵ', d: '↸', e: 'ᒷ', f: '⎓', g: '⊣',
                        h: '⍑', i: '╎', j: '⋮', k: 'ꖌ', l: 'ꖎ', m: 'ᒲ', n: 'リ',
                        o: '𝙹', p: '!¡', q: 'ᑑ', r: '∷', s: 'ᓭ', t: 'ℸ', u: '⚍',
                        v: '⍊', w: '∴', x: '̇/', y: '||', z: '⨅'
                    }[c.toLowerCase()] || c)
                },
                {
                    font: "sans-serif",
                    map: (c) => ({
                        a: '⠁', b: '⠃', c: '⠉', d: '⠙', e: '⠑', f: '⠋', g: '⠛',
                        h: '⠓', i: '⠊', j: '⠚', k: '⠅', l: '⠇', m: '⠍', n: '⠝',
                        o: '⠕', p: '⠏', q: '⠟', r: '⠗', s: '⠎', t: '⠞', u: '⠥',
                        v: '⠧', w: '⠺', x: '⠭', y: '⠽', z: '⠵'
                    }[c.toLowerCase()] || c)
                },
                {
                    font: "serif",
                    map: (c) => ({
                        a: 'ᚨ', b: 'ᛒ', c: 'ᚲ', d: 'ᛞ', e: 'ᛖ', f: 'ᚠ', g: 'ᚷ',
                        h: 'ᚺ', i: 'ᛁ', j: 'ᛃ', k: 'ᚲ', l: 'ᛚ', m: 'ᛗ', n: 'ᚾ',
                        o: 'ᛟ', p: 'ᛈ', q: 'ᚲ', r: 'ᚱ', s: 'ᛊ', t: 'ᛏ', u: 'ᚢ',
                        v: 'ᚹ', w: 'ᚹ', x: 'ᛉ', y: 'ᛇ', z: 'ᛉ'
                    }[c.toLowerCase()] || c)
                },
                {
                    font: "'Rubik Glitch', cursive",
                    map: (c) => c
                },
                {
                    font: "sans-serif",
                    map: (c) => {
                        const code = c.toUpperCase().charCodeAt(0);
                        return (code >= 65 && code <= 90)
                            ? String.fromCodePoint(0x24B6 + (code - 65))
                            : c;
                    }
                },
                {
                    font: "monospace",
                    map: (c) => {
                        const code = c.charCodeAt(0);
                        return (code >= 33 && code <= 126)
                            ? String.fromCodePoint(0xFF01 + (code - 33))
                            : c;
                    }
                }
                // ts would've been hell to copy one for one, little will they know i used google ai rq just to gather all those fonts, ts sucked
            ];

            chars.forEach((ch) => {
                ch.style.fontFamily = finalFont;
                const w = ch.offsetWidth;
                const h = ch.offsetHeight;
                ch.style.width = `${w}px`;
                ch.style.height = `${h}px`;
                ch.style.textAlign = 'center';
            });

            const tasks = chars.map(async (ch, idx) => {
                const originalChar = ch.textContent;
                if (originalChar === ' ') return;

                await sleep(idx * 28);
                const totalSteps = 7 + (idx % 4);
                let stageOffset = (idx * 3) % ROULETTE_STAGES.length;

                for (let step = 0; step < totalSteps; step++) {
                    if (isCancelled()) return;

                    const stage = ROULETTE_STAGES[(stageOffset + step) % ROULETTE_STAGES.length];
                    ch.style.fontFamily = stage.font;
                    ch.textContent = stage.map(originalChar);

                    const stepDelay = step > totalSteps - 3 ? 75 : 45;
                    await sleep(stepDelay);
                }

                if (!isCancelled()) {
                    ch.style.fontFamily = finalFont;
                    ch.textContent = originalChar;
                }
            });

            await Promise.all(tasks);
        }
    },

    ideas: {
        finalFont: "'VT323', 'Courier New', monospace",
        _lastId: null,
        async enter({ link, originalText, finalFont, isCancelled, sleep }) {
            link.textContent = '';
            link.style.fontFamily = finalFont;
            link.style.whiteSpace = 'nowrap';

            const cursor = document.createElement('span');
            cursor.className = 'menu-cursor';

            let current = '';

            const render = (flash = false) => {
                link.textContent = '';
                if (flash) {
                    const span = document.createElement('span');
                    span.className = 'menu-autocorrect-flash';
                    span.textContent = current;
                    link.appendChild(span);
                } else {
                    link.appendChild(document.createTextNode(current));
                }
                link.appendChild(cursor);
            };

            const typeStr = async (str, minMs = 38, maxMs = 75) => {
                for (const ch of str) {
                    if (isCancelled()) return;
                    current += ch;
                    render();
                    await sleep(minMs + Math.floor(Math.random() * (maxMs - minMs)));
                }
            };

            const backspaceChars = async (count, delayMs = 55) => {
                for (let i = 0; i < count; i++) {
                    if (isCancelled() || current.length === 0) return;
                    current = current.slice(0, -1);
                    render();
                    await sleep(delayMs);
                }
            };

            const backspaceWords = async (delayMs = 110) => {
                while (current.length > 0) {
                    if (isCancelled()) return;
                    current = current.replace(/\s+$/, '');
                    const lastSpace = current.lastIndexOf(' ');
                    current = lastSpace === -1 ? '' : current.slice(0, lastSpace + 1);
                    render();
                    await sleep(delayMs);
                }
            };

            const autocorrectTo = async (replacement) => {
                if (isCancelled()) return;
                current = replacement;
                render(true);
            };

            const scenarios = [
                // --- we all had these ---
                {
                    id: 'typo_iedas',
                    run: async () => {
                        await typeStr('My Iedas', 45, 75);
                        await sleep(220);
                        await backspaceChars(4, 55);
                        await sleep(80);
                        await typeStr('deas', 45, 75);
                    }
                },
                {
                    id: 'typo_caps_lock',
                    run: async () => {
                        await typeStr('mY iDEAS', 45, 75);
                        await sleep(340);
                        await backspaceChars(8, 35);
                        await sleep(110);
                        await typeStr('My Ideas', 45, 75);
                    }
                },
                {
                    id: 'typo_ideaz',
                    run: async () => {
                        await typeStr('My Ideaz', 45, 75);
                        await sleep(190);
                        await backspaceChars(1, 60);
                        await sleep(70);
                        await typeStr('s', 50, 80);
                    }
                },
                {
                    id: 'typo_ny_ideas',
                    run: async () => {
                        await typeStr('Ny Ideas', 45, 75);
                        await sleep(260);
                        await backspaceChars(8, 40);
                        await sleep(90);
                        await typeStr('My Ideas', 45, 75);
                    }
                },
                {
                    id: 'typo_double_space',
                    run: async () => {
                        await typeStr('My   Ide', 45, 75);
                        await sleep(810);
                        await backspaceChars(5, 50);
                        await sleep(80);
                        await typeStr('Ideas', 45, 75);
                    }
                },
                {
                    id: 'typo_missed_m',
                    run: async () => {
                        await typeStr('y Ideas', 45, 75);
                        await sleep(230);
                        await backspaceChars(9, 40);
                        await sleep(90);
                        await typeStr('My Ideas', 45, 75);
                    }
                },
                {
                    id: 'typo_ideas_swapped',
                    run: async () => {
                        await typeStr('My idaes', 45, 75);
                        await sleep(510);
                        await backspaceChars(3, 50);
                        await sleep(75);
                        await typeStr('eas', 45, 75);
                    }
                },

                // --- the actually funny stuff ---
                {
                    id: 'gag_idiot_ide',
                    run: async () => {
                        await typeStr('My idiot ide', 45, 75);
                        await sleep(450);
                        await backspaceChars(9, 95);
                        await sleep(120);
                        await typeStr('ideas', 45, 75);
                    }
                },
                {
                    id: 'gag_by_ideas',
                    run: async () => {
                        await typeStr('By ideas', 45, 75);
                        await sleep(1500);
                        await backspaceChars(8, 18);
                        await sleep(60);
                        await typeStr('My ideas', 16, 28);
                    }
                },
                {
                    id: 'gag_what_other_options',
                    run: async () => {
                        await typeStr('Bro what other options can i even type in here bruh', 26, 48);
                        await sleep(550);
                        await autocorrectTo('Oh right');
                        await sleep(550);
                        await backspaceWords(8);
                        await sleep(120);
                        await typeStr('My ideas', 42, 70);
                    }
                },
                {
                    id: 'gag_ideations_fight',
                    run: async () => {
                        await typeStr('My idea', 45, 75);
                        await sleep(220);
                        await autocorrectTo('My ideations');
                        await sleep(420);
                        await backspaceChars(5, 50);
                        await sleep(720);
                        await autocorrectTo('My ideations');
                        await sleep(420);
                        await backspaceChars(6, 50);
                        await sleep(1560);
                        await typeStr('es', 55, 85);
                    }
                },
                {
                    id: 'gag_must_see',
                    run: async () => {
                        await typeStr('My eye is shut and I must see', 32, 58);
                        await sleep(320);
                        await autocorrectTo('My ideas');
                    }
                },
                {
                    id: 'gag_dyslexia',
                    run: async () => {
                        await typeStr('My ideaoisesysea', 35, 65);
                        await sleep(340);
                        await autocorrectTo('My dyslexia');
                    }
                },
                {
                    id: 'gag_grievances',
                    run: async () => {
                        await typeStr('My grievances', 48, 80);
                    }
                },
                {
                    id: 'gag_pet_rat',
                    run: async () => {
                        await typeStr('My pet rat is the main creative lead and it sucks at its job', 24, 44);
                        await sleep(380);
                        await autocorrectTo('My ideas');
                    }
                },
                {
                    id: 'gag_thy_ideations',
                    run: async () => {
                        await typeStr('Thy ideations', 45, 75);
                        await sleep(320);
                        await autocorrectTo('My ideas');
                    }
                },
                {
                    id: 'gag_ikea',
                    run: async () => {
                        await typeStr('My ideas', 45, 75);
                        await sleep(1300);
                        await autocorrectTo('My IKEA');
                    }
                },
                {
                    id: 'gag_baked_beans',
                    run: async () => {
                        await typeStr('A single can of baked beans', 34, 58);
                        await sleep(420);
                        await backspaceWords(85);
                        await sleep(100);
                        await typeStr('My ideas', 45, 70);
                    }
                },
                {
                    id: 'gag_sleep_deprived',
                    run: async () => {
                        await typeStr('My 3am hallucinations', 38, 66);
                        await sleep(350);
                        await autocorrectTo('My ideas');
                    }
                },
                {
                    id: 'gag_empty_head',
                    run: async () => {
                        await typeStr('Error 418: im an ideapot', 32, 55);
                        await sleep(380);
                        await autocorrectTo('My ideas');
                    }
                },
                {
                    id: 'gag_cozy_chaos',
                    run: async () => {
                        await typeStr('Seven half-finished tabs and a dream', 30, 52);
                        await sleep(400);
                        await autocorrectTo('My ideas');
                    }
                },
                {
                    id: 'gag_spellcheck_panic',
                    run: async () => {
                        await typeStr('My idesaa', 42, 70);
                        await sleep(660);
                        await autocorrectTo('My ideas');
                    }
                },

                // the one and only beloved one
                {
                    id: 'just_mommyka',
                    run: async () => {
                        await typeStr('Just Monika.', 42, 70);
                        await sleep(1060);
                        await autocorrectTo('Hell yea');
                        await sleep(460);
                        await autocorrectTo('Just Ideas');

                    }
                }
            ];

            // unseen scripts get weight 1.0; seen scripts drop to 1 / (1 + seenCount * 4)
            const MEMORY_KEY = 'ideas_scenario_seen_counts';
            let seenCounts = {};
            try {
                seenCounts = JSON.parse(localStorage.getItem(MEMORY_KEY) || '{}');
            } catch (_) {
                seenCounts = {};
            }

            const weightedPool = scenarios.map((item) => {
                const count = seenCounts[item.id] || 0;
                const isLast = item.id === this._lastId;
                const weight = isLast ? 0.02 : 1 / (1 + count * 4);
                return { item, weight };
            });

            const totalWeight = weightedPool.reduce((sum, entry) => sum + entry.weight, 0);
            let roll = Math.random() * totalWeight;
            let chosen = weightedPool[0].item;
            for (const entry of weightedPool) {
                roll -= entry.weight;
                if (roll <= 0) {
                    chosen = entry.item;
                    break;
                }
            }

            this._lastId = chosen.id;
            seenCounts[chosen.id] = (seenCounts[chosen.id] || 0) + 1;
            try {
                localStorage.setItem(MEMORY_KEY, JSON.stringify(seenCounts));
            } catch (_) {
            }

            render();
            await chosen.run();
        }
    },

    social: {
        finalFont: "Impact, 'Arial Narrow Bold', sans-serif",
        async enter({ chars, finalFont, isCancelled, sleep }) {
            chars.forEach((ch) => {
                const dx = (Math.random() - 0.5) * 176;
                const dy = (Math.random() - 0.5) * 172;
                const rot = (Math.random() - 0.5) * 45;
                ch.style.transition = 'none';
                ch.style.fontFamily = finalFont;
                ch.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${rot.toFixed(1)}deg)`;
            });

            await sleep(40);

            for (let i = 0; i < chars.length; i++) {
                if (isCancelled()) return;
                const ch = chars[i];
                ch.style.transition = 'transform 160ms cubic-bezier(0.2, 1.35, 0.4, 1)';
                ch.style.transform = 'translate(0px, 0px) rotate(0deg)';
                await sleep(24);
            }
        }
    }
};

function splitLinkIntoChars(link, text) {
    link.textContent = '';
    link.setAttribute('aria-label', text);

    return [...text].map((char) => {
        const span = document.createElement('span');
        span.className = 'menu-char';
        span.setAttribute('aria-hidden', 'true');
        span.textContent = char;
        link.appendChild(span);
        return span;
    });
}

(function initSelectionHover() {
    document.querySelectorAll('.top-center-content > p').forEach((item) => {
        const rotation = Math.random() * 24 - 12;
        item.style.setProperty('--hover-tilt', `${rotation}deg`);

        const link = item.querySelector('a');
        if (!link) return;

        const originalText = link.textContent.trim();
        const lookupText = `${link.getAttribute('href') || ''} ${originalText}`;
        const key = resolveAccentKey(lookupText);

        let chars = splitLinkIntoChars(link, originalText);
        let runToken = 0;

        const lockHitbox = () => {
            item.style.minWidth = `${item.offsetWidth}px`;
            item.style.minHeight = `${item.offsetHeight}px`;
        };
        lockHitbox();
        window.addEventListener('resize', lockHitbox);

        if (key) {
            const hoverHex = PAGE_ACCENTS[key];
            item.style.setProperty('--item-hover-color', hoverHex);
        }

        item.addEventListener('mouseenter', () => {
            if (key) applyAccentTheme(PAGE_ACCENTS[key]);

            runToken += 1;
            const currentToken = runToken;
            const isCancelled = () => currentToken !== runToken;
            const sleep = (ms) => new Promise((r) => window.setTimeout(r, ms));

            chars = splitLinkIntoChars(link, originalText);
            link.style.fontFamily = '';

            const procedure = key ? MENU_FONT_PROCEDURES[key] : null;
            if (procedure) {
                procedure.enter({
                    link,
                    chars,
                    originalText,
                    finalFont: procedure.finalFont,
                    isCancelled,
                    sleep
                });
            }
        });

        item.addEventListener('mouseleave', () => {
            resetAccentTheme();

            runToken += 1;
            link.style.fontFamily = '';
            chars = splitLinkIntoChars(link, originalText);
        });
    });
})();

// a lil easter eggs wont hurt nobody
(async function initTitleEyeEasterEgg() {
    const titleEye = document.querySelector('h1 .emoji-wrapper');
    if (!titleEye) return;

    const visual = titleEye.querySelector('.custom-emoji');
    const tooltip = titleEye.querySelector('.emoji-tooltip');
    if (!visual) return;

    const DEFAULT_NAME = 'happy';
    const HOVER_NAME = 'question';
    const BLUSH_OVERLAY = 'blush_3.gif';
    const BLUSH_DURATION_MS = 3000;
    const RAINBOW_THRESHOLD = 100;

    let clickCount = 0;
    let rainbowHue = 0;
    let isHovered = false;
    let isBlushing = false;
    let blushTimer = null;

    const blushImg = document.createElement('img');
    blushImg.src = `img/emoji/${BLUSH_OVERLAY}`;
    blushImg.alt = '';
    blushImg.draggable = false;
    blushImg.setAttribute('aria-hidden', 'true');
    blushImg.className = 'blush-overlay';
    blushImg.hidden = true;
    titleEye.appendChild(blushImg);

    const spriteTracks = {
        happy: await decodeGifFrames('img/emoji/happy.gif'),
        question: await decodeGifFrames('img/emoji/question.gif'),
        blush_3: await decodeGifFrames('img/emoji/blush_3.gif')
    };

    let frameIndex = 0;
    let lastFrameTime = performance.now();

    function getBaseTrack() {
        const name = (isHovered && !isBlushing) ? HOVER_NAME : DEFAULT_NAME;
        return spriteTracks[name];
    }

    function applyCurrentFrame() {
        const baseTrack = getBaseTrack();
        const baseFrame = baseTrack[frameIndex % baseTrack.length];

        visual.style.webkitMaskImage = `url("${baseFrame.url}")`;
        visual.style.maskImage = `url("${baseFrame.url}")`;

        if (isBlushing) {
            const b3 = spriteTracks.blush_3[frameIndex % spriteTracks.blush_3.length];
            blushImg.src = b3.url;
        }
    }

    function syncEyeExpression() {
        blushImg.hidden = !isBlushing;

        if (tooltip) {
            const baseName = (isHovered && !isBlushing) ? HOVER_NAME : DEFAULT_NAME;
            tooltip.textContent = isBlushing ? ':blush:' : `:${baseName}:`;
        }

        applyCurrentFrame();
    }

    function syncLoop(now) {
        const baseTrack = getBaseTrack();
        const currentDelay = baseTrack[frameIndex % baseTrack.length].durationMs;

        if (now - lastFrameTime >= currentDelay) {
            lastFrameTime = now;
            frameIndex += 1;
            applyCurrentFrame();
        }

        requestAnimationFrame(syncLoop);
    }

    requestAnimationFrame(syncLoop);

    titleEye.addEventListener('mouseenter', () => {
        isHovered = true;
        syncEyeExpression();
    });

    titleEye.addEventListener('mouseleave', () => {
        isHovered = false;
        syncEyeExpression();
    });

    function startRainbowLoop() {
        if (isRainbowMode) return;
        isRainbowMode = true;

        function tick() {
            rainbowHue = (rainbowHue + 2.5) % 360;
            const perceptualRainbow = `oklch(78% 0.16 ${rainbowHue.toFixed(1)}deg)`;
            const mutedRainbow = `oklch(55% 0.12 ${rainbowHue.toFixed(1)}deg)`;

            const root = document.documentElement;
            root.style.setProperty('--accent', perceptualRainbow);
            root.style.setProperty('--accent-muted', mutedRainbow);

            requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
    }

    function spawnFloatingHearts(originRect) {
        const count = 3 + Math.floor(Math.random() * 3);

        for (let i = 0; i < count; i++) {
            const colorTag = isRainbowMode ? '#accent' : '#ff5c8a';
            const scale = (0.7 + Math.random() * 0.45).toFixed(2);
            const heartNode = createEmojiNode(`:heart*${scale}${colorTag}:`, 'heart', `*${scale}${colorTag}`);

            heartNode.classList.add('floating-title-heart');

            const startX = originRect.left + originRect.width * (0.2 + Math.random() * 0.6);
            const startY = originRect.top + originRect.height * (0.2 + Math.random() * 0.4);
            const driftX = (Math.random() - 0.5) * 65;
            const driftY = -(40 + Math.random() * 45);
            const wiggleDir = Math.random() < 0.5 ? 1 : -1;
            const wiggleAmp = (10 + Math.random() * 12) * wiggleDir;
            const tiltAmp = (18 + Math.random() * 18) * wiggleDir;

            heartNode.style.left = `${startX}px`;
            heartNode.style.top = `${startY}px`;
            heartNode.style.setProperty('--drift-x', `${driftX.toFixed(1)}px`);
            heartNode.style.setProperty('--drift-y', `${driftY.toFixed(1)}px`);
            heartNode.style.setProperty('--wiggle-x', `${wiggleAmp.toFixed(1)}px`);
            heartNode.style.setProperty('--wiggle-rot', `${tiltAmp.toFixed(1)}deg`);

            document.body.appendChild(heartNode);
            window.setTimeout(() => heartNode.remove(), 520);
        }
    }

    titleEye.addEventListener('click', (e) => {
        e.stopPropagation();
        clickCount += 1;

        if (clickCount >= RAINBOW_THRESHOLD && !isRainbowMode) {
            startRainbowLoop();
        }

        isBlushing = true;
        syncEyeExpression();
        clearTimeout(blushTimer);
        blushTimer = window.setTimeout(() => {
            isBlushing = false;
            syncEyeExpression();
        }, BLUSH_DURATION_MS);

        titleEye.classList.remove('is-clicked');
        void titleEye.offsetWidth;
        titleEye.classList.add('is-clicked');

        spawnFloatingHearts(titleEye.getBoundingClientRect());
    });
})();

// 5-minute idle creeper
// enjoy absolute cinema, nerds
(function initIdleBadOverlay() {
    const IDLE_DELAY_MS = 5 * 60 * 1000; // 5 mins in case you forgor dummy
    const FADE_IN_DURATION = '10s';
    const FADE_OUT_DURATION = '0.6s';

    const overlay = document.createElement('img');
    overlay.src = 'img/bad.gif';
    overlay.alt = '';
    overlay.draggable = false;
    overlay.setAttribute('aria-hidden', 'true');
    overlay.className = 'idle-bad-overlay';
    document.body.appendChild(overlay);

    let idleTimer = null;
    let isIdle = false;

    function triggerIdleCreep() {
        isIdle = true;
        overlay.style.transitionDuration = FADE_IN_DURATION;
        overlay.classList.add('is-active');
    }

    function resetIdleTimer() {
        if (isIdle) {
            isIdle = false;
            overlay.style.transitionDuration = FADE_OUT_DURATION;
            overlay.classList.remove('is-active');
        }

        clearTimeout(idleTimer);
        idleTimer = window.setTimeout(triggerIdleCreep, IDLE_DELAY_MS);
    }

    const ACTIVITY_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'];
    ACTIVITY_EVENTS.forEach((evt) => {
        window.addEventListener(evt, resetIdleTimer, { passive: true });
    });

    resetIdleTimer();
})();

// sad reality: this file hit 2111 lines just for the main menu, v1.1.0. wtf. 
// now im gonna need to split it up for other pages bruh

// util
async function decodeGifFrames(url) {
    const res = await fetch(url);
    const buffer = await res.arrayBuffer();

    if (!('ImageDecoder' in window)) {
        return [{ url, durationMs: 100 }];
    }

    const decoder = new ImageDecoder({ data: buffer, type: 'image/gif' });
    await decoder.tracks.ready;
    const frameCount = decoder.tracks.selectedTrack.frameCount;
    const frames = [];

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    for (let i = 0; i < frameCount; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        canvas.width = image.displayWidth;
        canvas.height = image.displayHeight;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0);

        frames.push({
            url: canvas.toDataURL('image/png'),
            durationMs: Math.max(20, (image.duration || 100000) / 1000)
        });
        image.close();
    }

    decoder.close();
    return frames;
}
