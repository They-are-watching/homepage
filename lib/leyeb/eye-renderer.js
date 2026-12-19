export class EyeRenderer {
    constructor(container, options = {}) {
        if (!container?.appendChild || !container.ownerDocument?.createElement) {
            throw new TypeError("EyeRenderer requires a DOM container.");
        }

        this.container = container;
        this.document = container.ownerDocument;
        this.className = options.className ?? "eye";
        this.elements = new Map();
        this.imageCache = new Map();
        this.renderState = new Map();
        this.visibility = new Map();
        this.ownedElements = new WeakSet();
    }

    render(key, frame) {
        if (key === undefined || key === null) throw new TypeError("An eye key is required.");
        if (!frame || typeof frame !== "object") throw new TypeError("A valid eye frame is required.");
        if (typeof frame.src !== "string" || !frame.src.trim()) throw new TypeError("An eye frame must contain an image URL.");

        const position = frame.position ?? frame;
        const x = finiteValue(position.x, 0, "x position");
        const y = finiteValue(position.y, 0, "y position");
        const size = finiteValue(frame.size, 0, "virtual size");
        const aspectRatio = finiteValue(frame.aspectRatio, 1, "image aspect ratio");
        const width = aspectRatio >= 1 ? size : size * aspectRatio;
        const height = aspectRatio >= 1 ? size / aspectRatio : size;
        const opacity = clamp(finiteValue(frame.opacity, 1, "opacity"), 0, 1);
        const rotation = finiteValue(frame.rotationDeg, 0, "rotation");
        const scale = finiteValue(frame.scale, 1, "scale");

        if (size <= 0 || aspectRatio <= 0 || scale <= 0) throw new RangeError("Eye virtual size, aspect ratio, and scale must be greater than zero.");

        let element = this.elements.get(key);
        if (!element) {
            element = this.document.createElement("img");
            element.className = this.className;
            element.alt = "";
            element.draggable = false;
            element.setAttribute("aria-hidden", "true");
            element.style.position = "absolute";
            element.style.pointerEvents = "none";
            element.style.transformOrigin = "center center";
            element.style.border = "0";
            element.style.background = "transparent";
            this.container.appendChild(element);
            this.elements.set(key, element);
            this.ownedElements.add(element);
            this.renderState.set(key, {});
            this.visibility.set(key, true);
        }

        const previous = this.renderState.get(key);
        if (previous.src !== frame.src) {
            element.src = frame.src;
            element.dataset.src = frame.src;
            previous.src = frame.src;
        }

        setStyle(element, previous, "left", `${x}px`);
        setStyle(element, previous, "top", `${y}px`);
        setStyle(element, previous, "width", `${width}px`);
        setStyle(element, previous, "height", `${height}px`);
        setStyle(element, previous, "opacity", String(opacity));
        setStyle(element, previous, "transform", `translate(-50%, -50%) rotate(${rotation}deg) scale(${scale})`);

        return element;
    }

    isOwnedElement(element) {
        return Boolean(element && this.ownedElements.has(element));
    }

    setVisible(key, visible) {
        const element = this.elements.get(key);
        if (!element) return false;
        const next = Boolean(visible);
        if (this.visibility.get(key) === next) return true;
        element.style.visibility = next ? "visible" : "hidden";
        this.visibility.set(key, next);
        return true;
    }

    remove(key) {
        const element = this.elements.get(key);
        if (!element) return false;
        element.remove();
        this.elements.delete(key);
        this.renderState.delete(key);
        this.visibility.delete(key);
        return true;
    }

    clear() {
        for (const element of this.elements.values()) element.remove();
        this.elements.clear();
        this.renderState.clear();
        this.visibility.clear();
    }

    async preload(Eye, options = {}) {
        if (!Eye || !Array.isArray(Eye.dataset)) throw new TypeError("preload() requires an eye library.");
        const concurrency = Math.max(1, Math.floor(finiteValue(options.concurrency, 8, "preload concurrency")));
        const urls = [
            ...Eye.dataset.map(record => record?.src),
            ...(Eye.assets?.spawnFrames ?? []).map(frame => frame?.src),
            ...(Eye.assets?.popFrames ?? []).map(frame => frame?.src)
        ].filter(url => typeof url === "string" && url.trim());
        const uniqueUrls = [...new Set(urls)];

        for (let index = 0; index < uniqueUrls.length; index += concurrency) {
            await Promise.all(uniqueUrls.slice(index, index + concurrency).map(url => this.preloadImage(url)));
        }

        return uniqueUrls.length;
    }

    preloadImage(url) {
        if (typeof url !== "string" || !url.trim()) return Promise.reject(new TypeError("A valid image URL is required."));
        if (this.imageCache.has(url)) return this.imageCache.get(url);

        const ImageConstructor = this.document.defaultView?.Image ?? globalThis.Image;
        if (typeof ImageConstructor !== "function") return Promise.reject(new Error("Image preloading is unavailable in this environment."));

        const promise = new Promise((resolve, reject) => {
            const image = new ImageConstructor();
            image.decoding = "async";
            image.onload = () => resolve(image);
            image.onerror = () => {
                this.imageCache.delete(url);
                reject(new Error(`Could not preload eye image: ${url}`));
            };
            image.src = url;
            if (image.complete && image.naturalWidth > 0) resolve(image);
        });

        this.imageCache.set(url, promise);
        return promise;
    }

    destroy() {
        this.clear();
        this.imageCache.clear();
    }
}

function setStyle(element, state, property, value) {
    if (state[property] === value) return;
    element.style[property] = value;
    state[property] = value;
}

function finiteValue(value, fallback, label) {
    const number = value === undefined || value === null ? fallback : Number(value);
    if (!Number.isFinite(number)) throw new TypeError(`Eye ${label} must be a finite number.`);
    return number;
}

function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
}
