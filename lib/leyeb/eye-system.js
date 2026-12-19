import { EyeRenderer } from "./eye-renderer.js";

export class EyeSystem {
    constructor(EyeFactory, container, options = {}) {
        if (!EyeFactory || typeof EyeFactory.spawn !== "function") {
            throw new TypeError("EyeSystem requires an eye library factory.");
        }

        const resolvedContainer = resolveContainer(container);
        if (!resolvedContainer) {
            throw new TypeError("EyeSystem requires a valid rendering container.");
        }

        const view = resolvedContainer.ownerDocument?.defaultView;
        if (!view || typeof view.requestAnimationFrame !== "function") {
            throw new Error("EyeSystem requires a browser with requestAnimationFrame support.");
        }

        this.EyeFactory = EyeFactory;
        this.container = resolvedContainer;
        this.document = resolvedContainer.ownerDocument;
        this.view = view;
        this.renderer = new EyeRenderer(resolvedContainer, options.rendererOptions);
        this.instances = new Map();
        this.controllers = new Set();
        this.observedSpawnElements = new Map();
        this.spawnOptions = normalizeSpawnOptions(options.spawn, options.spawnArea);
        this.nextId = 1;
        this.nextControllerId = 1;
        this.frameId = null;
        this.running = false;
        this.enabled = options.autoStart !== false;
        this.pauseWhenHidden = options.pauseWhenHidden !== false;
        this.destroyed = false;
        this.requestFrame = view.requestAnimationFrame.bind(view);
        this.cancelFrame = view.cancelAnimationFrame?.bind(view) ?? (() => {});
        this.boundTick = timestamp => this.tick(timestamp);
        this.boundVisibilityChange = () => this.handleVisibilityChange();
        this.boundEnvironmentChange = () => this.syncEnvironment();

        if (this.pauseWhenHidden) {
            this.document.addEventListener("visibilitychange", this.boundVisibilityChange);
        }

        this.installEnvironmentObservers();
    }

    get managedCount() {
        let count = 0;
        for (const instance of this.instances.values()) {
            if (instance.managed) count += 1;
        }
        return count;
    }

    get activeManagedCount() {
        let count = 0;
        for (const instance of this.instances.values()) {
            if (instance.managed && !instance.suspended && !instance.destroyed) count += 1;
        }
        return count;
    }

    spawn(config = {}) {
        this.ensureActive();

        if (!config || typeof config !== "object" || Array.isArray(config)) {
            throw new TypeError("Eye configuration must be an object.");
        }

        if (config.managed !== undefined && typeof config.managed !== "boolean") {
            throw new TypeError("Eye managed option must be a boolean.");
        }

        const id = config.id ?? `eye-${this.nextId++}`;
        if (
            (typeof id !== "string" && typeof id !== "number") ||
            (typeof id === "string" && !id.trim()) ||
            (typeof id === "number" && !Number.isFinite(id))
        ) {
            throw new TypeError("Eye id must be a non-empty string or a finite number.");
        }
        if (this.instances.has(id)) {
            throw new Error(`An eye with id "${id}" already exists.`);
        }

        const engineConfig = { ...config };
        const managed = engineConfig.managed !== false;
        const spawnConfig = resolveInstanceSpawnOptions(engineConfig, this.spawnOptions);
        delete engineConfig.id;
        delete engineConfig.managed;
        delete engineConfig.spawn;
        delete engineConfig.spawnArea;

        let placement = null;
        if (engineConfig.position === undefined && spawnConfig) {
            placement = sampleSpawnPosition(
                spawnConfig,
                this.container,
                this.document,
                this.view,
                this.instances,
                engineConfig
            );
            if (placement) engineConfig.position = placement.position;
        }

        const engine = this.EyeFactory.spawn(engineConfig);
        const instance = new EyeInstance(this, id, engine, managed, placement?.boundary ?? null);
        this.instances.set(id, instance);
        this.observeSpawnElement(instance.spawnBoundary?.sourceElement);
        this.syncInstanceAvailability(instance);
        this.renderer.render(id, engine.currentFrame);
        this.renderer.setVisible(id, !instance.suspended);

        if (this.enabled && managed && !instance.suspended) this.start();
        return instance;
    }

    get(id) {
        return this.instances.get(id) ?? null;
    }

    createController(config = {}) {
        this.ensureActive();
        const controller = new EyeController(this, `controller-${this.nextControllerId++}`, config);
        this.controllers.add(controller);
        if (config.eyes !== undefined) controller.add(config.eyes);
        return controller;
    }

    remove(idOrInstance) {
        const id = idOrInstance instanceof EyeInstance ? idOrInstance.id : idOrInstance;
        return this.removeById(id);
    }

    removeById(id) {
        const instance = this.instances.get(id);
        if (!instance) return false;

        instance._controller?.remove(instance);
        this.instances.delete(id);
        this.unobserveSpawnElement(instance.spawnBoundary?.sourceElement);
        this.renderer.remove(id);
        instance.markDestroyed();

        if (this.activeManagedCount === 0) this.haltLoop();
        return true;
    }

    clear() {
        for (const instance of [...this.instances.values()]) {
            this.removeById(instance.id);
        }
    }

    preload(options = {}) {
        this.ensureActive();
        return this.renderer.preload(this.EyeFactory, options);
    }

    update(timestamp = this.view.performance.now()) {
        this.ensureActive();
        timestamp = finiteValue(timestamp, "animation timestamp");

        for (const [id, instance] of [...this.instances]) {
            if (instance.destroyed || !instance.managed) continue;
            if (!this.syncInstanceAvailability(instance)) continue;
            const input = instance._controller?.inputFor(instance, timestamp) ?? {};
            this.advanceInstance(instance, input, timestamp);
            if (instance.engine.lifecycle === "dead") this.removeById(id);
        }

        return this.managedCount;
    }

    updateInstance(instance, input = {}, timestamp = this.view.performance.now()) {
        this.ensureActive();
        instance.ensureActive();
        timestamp = finiteValue(timestamp, "animation timestamp");
        if (!input || typeof input !== "object" || Array.isArray(input)) {
            throw new TypeError("Eye update input must be an object.");
        }
        if (!this.syncInstanceAvailability(instance)) return instance.engine.currentFrame;
        const controlledInput = instance._controller?.inputFor(instance, timestamp) ?? {};
        return this.advanceInstance(instance, { ...controlledInput, ...input }, timestamp);
    }

    advanceInstance(instance, input, timestamp) {
        const frame = instance.engine.update(input, timestamp);
        if (instance.engine.lifecycle === "dead") {
            this.removeById(instance.id);
            return frame;
        }
        if (instance.spawnBoundary && !this.syncInstanceAvailability(instance)) return instance.engine.currentFrame;
        const visibleFrame = instance.engine.currentFrame;
        this.renderer.render(instance.id, visibleFrame);
        return visibleFrame;
    }

    start() {
        this.ensureActive();
        this.enabled = true;
        if (this.running || this.activeManagedCount === 0 || this.isHidden()) return this;
        this.running = true;
        this.scheduleFrame();
        return this;
    }

    stop() {
        this.enabled = false;
        this.haltLoop();
        return this;
    }

    destroy() {
        if (this.destroyed) return;
        this.stop();
        this.clear();
        for (const controller of [...this.controllers]) controller.destroy();

        if (this.pauseWhenHidden) {
            this.document.removeEventListener("visibilitychange", this.boundVisibilityChange);
        }

        this.removeEnvironmentObservers();
        this.renderer.destroy();
        this.destroyed = true;
    }

    scheduleFrame() {
        if (!this.running || this.frameId !== null || this.activeManagedCount === 0) return;
        this.frameId = this.requestFrame(this.boundTick);
    }

    tick(timestamp) {
        this.frameId = null;
        if (!this.running) return;
        this.update(timestamp);
        if (this.running && this.activeManagedCount > 0) {
            this.scheduleFrame();
        } else {
            this.running = false;
        }
    }

    haltLoop() {
        this.running = false;
        if (this.frameId !== null) {
            this.cancelFrame(this.frameId);
            this.frameId = null;
        }
    }

    handleVisibilityChange() {
        if (this.isHidden()) {
            this.haltLoop();
            this.suspendAll();
            return;
        }
        this.syncEnvironment();
        if (this.enabled && this.activeManagedCount > 0) this.start();
    }

    isHidden() {
        return this.pauseWhenHidden && this.document.visibilityState === "hidden";
    }

    handleModeChange(instance) {
        instance.engine.lastTime = null;
        instance.engine.nextBlinkAt = null;
        if (instance.managed) {
            if (this.enabled && !instance.suspended) this.start();
        } else if (this.activeManagedCount === 0) {
            this.haltLoop();
        }
    }

    installEnvironmentObservers() {
        const MutationObserverClass = this.view.MutationObserver;
        if (typeof MutationObserverClass === "function") {
            this.mutationObserver = new MutationObserverClass(records => {
                if (records.some(record => !this.isRendererMutation(record))) this.boundEnvironmentChange();
            });
            this.mutationObserver.observe(this.document.documentElement ?? this.document, {
                attributes: true,
                attributeFilter: ["class", "style", "hidden", "aria-hidden"],
                childList: true,
                subtree: true
            });
        }

        const ResizeObserverClass = this.view.ResizeObserver;
        if (typeof ResizeObserverClass === "function") {
            this.resizeObserver = new ResizeObserverClass(this.boundEnvironmentChange);
            this.resizeObserver.observe(this.container);
        }

        this.view.addEventListener?.("resize", this.boundEnvironmentChange);
        this.document.addEventListener?.("scroll", this.boundEnvironmentChange, true);
    }

    isRendererMutation(record) {
        if (record.type === "attributes") return this.renderer.isOwnedElement(record.target);
        if (record.type === "childList") {
            const changed = [...(record.addedNodes ?? []), ...(record.removedNodes ?? [])];
            return changed.length > 0 && changed.every(node => this.renderer.isOwnedElement(node));
        }
        return false;
    }

    observeSpawnElement(element) {
        if (!element || element === this.container) return;
        const count = this.observedSpawnElements.get(element) ?? 0;
        this.observedSpawnElements.set(element, count + 1);
        if (count === 0 && this.resizeObserver) {
            try {
                this.resizeObserver.observe(element);
            } catch {
                this.observedSpawnElements.delete(element);
            }
        }
    }

    unobserveSpawnElement(element) {
        if (!element || element === this.container) return;
        const count = this.observedSpawnElements.get(element);
        if (count === undefined) return;
        if (count > 1) {
            this.observedSpawnElements.set(element, count - 1);
            return;
        }
        this.observedSpawnElements.delete(element);
        this.resizeObserver?.unobserve?.(element);
    }

    removeEnvironmentObservers() {
        this.mutationObserver?.disconnect();
        this.resizeObserver?.disconnect();
        this.observedSpawnElements.clear();
        this.view.removeEventListener?.("resize", this.boundEnvironmentChange);
        this.document.removeEventListener?.("scroll", this.boundEnvironmentChange, true);
    }

    syncEnvironment() {
        if (this.destroyed) return;
        for (const instance of [...this.instances.values()]) {
            this.syncInstanceAvailability(instance);
        }
        if (this.enabled && this.activeManagedCount > 0 && !this.isHidden()) this.start();
        else if (this.activeManagedCount === 0) this.haltLoop();
    }

    syncInstanceAvailability(instance) {
        if (instance.destroyed) return false;
        if (this.isHidden() || !elementIsVisible(this.container, this.document, this.view)) {
            this.setInstanceSuspended(instance, true);
            return false;
        }

        const boundary = instance.spawnBoundary;
        if (!boundary) {
            this.setInstanceSuspended(instance, false);
            return true;
        }

        const resolved = resolveBoundaryRect(boundary, this.container, this.document, this.view);
        if (!resolved || (resolved.sourceElement && !elementIsVisible(resolved.sourceElement, this.document, this.view))) {
            if (boundary.onUnavailable === "remove") {
                this.removeById(instance.id);
                return false;
            }
            this.setInstanceSuspended(instance, true);
            return false;
        }

        const outside = boundary.outside;
        const dimensions = instance.engine.getDimensions();
        if (outside !== "ignore" && !pointInside(instance.engine.position, resolved, dimensions.width, dimensions.height)) {
            if (outside === "remove") {
                this.removeById(instance.id);
                return false;
            }
            if (outside === "hide") {
                this.setInstanceSuspended(instance, true);
                return false;
            }
            if (outside === "clamp") {
                instance.engine.setPosition(clampPointToRect(instance.engine.position, resolved, dimensions.width, dimensions.height));
            }
        }

        this.setInstanceSuspended(instance, false);
        return true;
    }

    setInstanceSuspended(instance, suspended) {
        if (instance.suspended === suspended) return;
        instance.suspended = suspended;
        this.renderer.setVisible(instance.id, !suspended);
        if (!suspended) {
            instance.engine.lastTime = null;
            instance.engine.nextBlinkAt = null;
        }
        if (suspended && this.activeManagedCount === 0) this.haltLoop();
        if (!suspended && this.enabled && instance.managed) this.start();
    }

    suspendAll() {
        for (const instance of this.instances.values()) this.setInstanceSuspended(instance, true);
    }

    ensureActive() {
        if (this.destroyed) throw new Error("EyeSystem has been destroyed.");
    }
}

class EyeInstance {
    constructor(system, id, engine, managed, spawnBoundary) {
        this.system = system;
        this.id = id;
        this.engine = engine;
        this._managed = managed;
        this._controller = null;
        this.spawnBoundary = spawnBoundary;
        this.suspended = false;
        this.destroyed = false;
    }

    get managed() {
        return this._managed;
    }

    get controller() {
        return this._controller;
    }

    get frame() {
        return this.engine.currentFrame;
    }

    get lifecycle() {
        return this.engine.lifecycle;
    }

    get debugState() {
        return this.engine.debugState;
    }

    lookAt(target) {
        return this.setTarget(target);
    }

    update(input = {}, timestamp = this.system.view.performance.now()) {
        this.ensureActive();
        if (this.managed) {
            throw new Error("This eye is library-managed. Set managed to false before calling eye.update().");
        }
        return this.system.updateInstance(this, input, timestamp);
    }

    setManaged(managed) {
        this.ensureActive();
        if (typeof managed !== "boolean") throw new TypeError("managed must be a boolean.");
        this._managed = managed;
        this.system.handleModeChange(this);
        return this;
    }

    setController(controller) {
        this.ensureActive();
        if (controller === null) {
            this._controller?.remove(this);
            return this;
        }
        if (!(controller instanceof EyeController) || controller.system !== this.system) {
            throw new TypeError("Controller must belong to this eye system.");
        }
        controller.add(this);
        return this;
    }

    setTarget(target) { this.ensureActive(); this.engine.setTarget(target); return this; }
    setPosition(position) { this.ensureActive(); this.engine.setPosition(position); this.system.syncInstanceAvailability(this); return this; }
    setSize(size) { this.ensureActive(); this.engine.setSize(size); this.system.syncInstanceAvailability(this); return this; }
    setRotation(rotationDeg) { this.ensureActive(); this.engine.setRotation(rotationDeg); return this; }
    setBehavior(behavior) { this.ensureActive(); this.engine.setBehavior(behavior); return this; }
    setSpeed(speed) { this.ensureActive(); this.engine.setSpeed(speed); return this; }
    setBlinking(enabled) { this.ensureActive(); this.engine.setBlinking(enabled); return this; }
    pauseBlinking(timestamp) { this.ensureActive(); this.engine.pauseBlinking(timestamp); return this; }
    resumeBlinking(timestamp) { this.ensureActive(); this.engine.resumeBlinking(timestamp); return this; }
    setBlinkConfig(config) { this.ensureActive(); this.engine.setBlinkConfig(config); return this; }
    setDazeTarget(target) { this.ensureActive(); this.engine.setDazeTarget(target); return this; }
    setPointsOfInterest(points) { this.ensureActive(); this.engine.setPoi(points); return this; }
    blink() { this.ensureActive(); this.engine.blink(); return this; }
    open() { this.ensureActive(); this.engine.open(); return this; }
    close() { this.ensureActive(); this.engine.close(); return this; }
    despawn() { this.ensureActive(); this.engine.despawn(); return this; }
    pop() { this.ensureActive(); this.engine.pop(); return this; }
    destroy() { if (this.destroyed) return false; return this.system.removeById(this.id); }
    markDestroyed() { this.destroyed = true; }
    ensureActive() { if (this.destroyed || this.system.destroyed) throw new Error("Eye instance is no longer active."); }
}

export class EyeController {
    constructor(system, id, config = {}) {
        if (!config || typeof config !== "object" || Array.isArray(config)) {
            throw new TypeError("Controller configuration must be an object.");
        }
        this.system = system;
        this.id = id;
        this.eyes = new Map();
        this.destroyed = false;
        this.startTime = null;
        this.phaseOffsetDeg = finiteValue(config.phaseOffsetDeg ?? 0, "controller phase offset");
        this.phaseIndices = new Map();
        this.phaseMode = config.phaseMode ?? "spread";
        if (!(["spread", "offset", "same"].includes(this.phaseMode))) {
            throw new RangeError('Controller phaseMode must be "spread", "offset", or "same".');
        }
        this.setPattern(config.type ?? config.pattern ?? "follow", config);
    }

    add(...values) {
        this.ensureActive();
        const flattened = values.flat(Infinity);
        for (const value of flattened) {
            const instance = value instanceof EyeInstance ? value : this.system.get(value);
            if (!instance || instance.system !== this.system || instance.destroyed) {
                throw new TypeError("Controller members must be active eyes from this system.");
            }
            if (instance._controller === this) continue;
            instance._controller?.remove(instance);
            this.eyes.set(instance.id, instance);
            instance._controller = this;
            this.reindex();
        }
        return this;
    }

    remove(value) {
        this.ensureActive();
        const id = value instanceof EyeInstance ? value.id : value;
        const instance = this.eyes.get(id);
        if (!instance) return false;
        this.eyes.delete(id);
        if (instance._controller === this) instance._controller = null;
        this.reindex();
        return true;
    }

    reindex() {
        this.phaseIndices.clear();
        let index = 0;
        for (const id of this.eyes.keys()) this.phaseIndices.set(id, index++);
    }

    setTarget(target) {
        this.ensureActive();
        if (this.type !== "follow") throw new Error("setTarget() is only available on follow controllers.");
        validateTargetSource(target);
        this.target = target;
        return this;
    }

    setPattern(type, options = {}) {
        this.ensureActive();
        const normalized = type === "lookAt" ? "follow" : type;
        if (!["follow", "direction", "orbit"].includes(normalized)) {
            throw new RangeError('Controller type must be "follow", "direction", or "orbit".');
        }
        this.type = normalized;
        if (normalized === "follow") {
            this.target = options.target ?? this.target ?? null;
            if (this.target !== null) validateTargetSource(this.target);
        } else {
            this.angleDeg = finiteValue(options.angleDeg ?? this.angleDeg ?? 0, "controller angle");
            this.distance = positiveValue(options.distance ?? this.distance ?? 1000, "controller distance");
            if (normalized === "orbit") {
                this.radius = positiveValue(options.radius ?? this.radius ?? this.distance, "controller orbit radius");
                this.speedDegPerSecond = finiteValue(options.speedDegPerSecond ?? options.speed ?? this.speedDegPerSecond ?? 30, "controller orbit speed");
            }
        }
        if (options.state !== undefined) this.state = normalizeControllerState(options.state);
        else this.state = this.state ?? "tracking";
        if (options.phaseMode !== undefined) {
            if (!["spread", "offset", "same"].includes(options.phaseMode)) throw new RangeError("Invalid controller phase mode.");
            this.phaseMode = options.phaseMode;
        }
        if (options.phaseOffsetDeg !== undefined) this.phaseOffsetDeg = finiteValue(options.phaseOffsetDeg, "controller phase offset");
        this.startTime = null;
        return this;
    }

    inputFor(eye, timestamp) {
        this.ensureActive();
        const instance = eye instanceof EyeInstance ? eye : this.system.get(eye);
        if (!instance || this.eyes.get(instance.id) !== instance) {
            throw new TypeError("Eye is not attached to this controller.");
        }
        const time = finiteValue(timestamp, "controller timestamp");
        let target;

        if (this.type === "follow") {
            target = typeof this.target === "function" ? this.target(time, instance) : this.target;
            if (target === null || target === undefined) return {};
            target = normalizeControllerPoint(target);
        } else {
            if (this.startTime === null) this.startTime = time;
            let angle = this.angleDeg;
            if (this.type === "orbit") {
                const index = this.phaseIndices.get(instance.id) ?? 0;
                const count = this.eyes.size;
                const phase = this.phaseMode === "same"
                    ? this.phaseOffsetDeg
                    : this.phaseMode === "spread" && count > 0
                        ? this.phaseOffsetDeg + (index / count) * 360
                        : index * this.phaseOffsetDeg;
                angle += ((time - this.startTime) / 1000) * this.speedDegPerSecond + phase;
            }
            const radians = angle * Math.PI / 180;
            const distance = this.type === "orbit" ? this.radius : this.distance;
            target = {
                x: instance.engine.position.x + Math.cos(radians) * distance,
                y: instance.engine.position.y + Math.sin(radians) * distance
            };
        }

        return { target, state: this.state ?? "tracking" };
    }

    destroy() {
        if (this.destroyed) return false;
        for (const instance of [...this.eyes.values()]) this.remove(instance);
        this.system.controllers.delete(this);
        this.destroyed = true;
        return true;
    }

    ensureActive() {
        if (this.destroyed || this.system.destroyed) throw new Error("Eye controller is no longer active.");
    }
}

function normalizeControllerState(value) {
    if (!["tracking", "dazing", "distracted"].includes(value)) {
        throw new RangeError("Controller state must be tracking, dazing, or distracted.");
    }
    return value;
}

function validateTargetSource(value) {
    if (typeof value === "function") return;
    normalizeControllerPoint(value);
}

function normalizeControllerPoint(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new TypeError("Controller target must be a point or a function returning a point.");
    }
    const x = Number(value.x);
    const y = Number(value.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("Controller target coordinates must be finite numbers.");
    return { x, y };
}

function normalizeSpawnOptions(config, fallbackArea) {
    if (config === undefined || config === null) {
        if (fallbackArea === undefined || fallbackArea === null) return null;
        return normalizeSpawnConfig({ regions: [{ area: fallbackArea }] });
    }
    if (!config || typeof config !== "object" || Array.isArray(config)) {
        throw new TypeError("spawn must be an object.");
    }
    return normalizeSpawnConfig(config);
}

function normalizeSpawnConfig(config) {
    const points = config.points ?? [];
    const regions = config.regions ?? [];
    if (!Array.isArray(points) || !Array.isArray(regions)) {
        throw new TypeError("spawn.points and spawn.regions must be arrays.");
    }
    const edgeBias = boundedNumber(config.edgeBias ?? 0, 0, 1, "spawn edgeBias");
    const avoidEyes = config.avoidEyes ?? false;
    if (typeof avoidEyes !== "boolean" && !(typeof avoidEyes === "number" && Number.isFinite(avoidEyes) && avoidEyes >= 0)) {
        throw new TypeError("spawn.avoidEyes must be a boolean or non-negative distance.");
    }
    const minDistance = nonNegativeNumber(config.minDistance ?? (typeof avoidEyes === "number" ? avoidEyes : 0), "spawn minDistance");
    const attempts = Math.round(boundedNumber(config.attempts ?? 32, 1, 200, "spawn attempts"));
    const outside = normalizeOutsideBehavior(config.outside ?? "clamp");

    const normalizedPoints = points.map((point, index) => {
        if (!point || typeof point !== "object" || Array.isArray(point)) throw new TypeError(`spawn point ${index} must be an object.`);
        const x = finiteValue(point.x, "spawn point x");
        const y = finiteValue(point.y, "spawn point y");
        const space = normalizeSpace(point.space ?? "container");
        const radius = nonNegativeNumber(point.radius ?? 0, `spawn point ${index} radius`);
        const weight = positiveValue(point.weight ?? 1, `spawn point ${index} weight`);
        return { type: "point", x, y, space, radius, weight, minDistance: point.minDistance, outside: normalizeOutsideBehavior(point.outside ?? outside) };
    });

    const normalizedRegions = regions.map((region, index) => {
        if (!region || typeof region !== "object" || Array.isArray(region)) throw new TypeError(`spawn region ${index} must be an object.`);
        const area = region.area ?? region.element ?? region;
        const weight = positiveValue(region.weight ?? 1, `spawn region ${index} weight`);
        const padding = nonNegativeNumber(region.padding ?? 0, `spawn region ${index} padding`);
        const regionEdgeBias = boundedNumber(region.edgeBias ?? edgeBias, 0, 1, `spawn region ${index} edgeBias`);
        const regionMinDistance = region.minDistance === undefined ? minDistance : nonNegativeNumber(region.minDistance, `spawn region ${index} minDistance`);
        const onUnavailable = region.onUnavailable ?? "hide";
        if (!["hide", "remove"].includes(onUnavailable)) throw new RangeError("spawn region onUnavailable must be hide or remove.");
        return {
            type: "region",
            area,
            weight,
            padding,
            edgeBias: regionEdgeBias,
            minDistance: regionMinDistance,
            outside: normalizeOutsideBehavior(region.outside ?? outside),
            onUnavailable
        };
    });

    if (normalizedPoints.length + normalizedRegions.length === 0) {
        throw new Error("spawn requires at least one point or region.");
    }

    return { points: normalizedPoints, regions: normalizedRegions, edgeBias, minDistance, avoidEyes, attempts, outside };
}

function resolveInstanceSpawnOptions(config, systemOptions) {
    const hasSpawn = Object.hasOwn(config, "spawn");
    const hasArea = Object.hasOwn(config, "spawnArea");
    if (!hasSpawn && !hasArea) return systemOptions;
    if (hasSpawn && config.spawn === null) return null;
    if (hasArea && config.spawnArea === null && !hasSpawn) return null;
    if (hasArea && config.spawnArea === null && hasSpawn) return systemOptions;
    if (hasArea && config.spawnArea !== undefined) {
        return normalizeSpawnConfig({
            ...(systemOptions ?? {}),
            points: [],
            regions: [{ area: config.spawnArea }]
        });
    }
    if (hasSpawn) {
        if (!config.spawn || typeof config.spawn !== "object" || Array.isArray(config.spawn)) {
            throw new TypeError("Per-eye spawn must be an object or null.");
        }
        const hasLocalSources = config.spawn.points !== undefined || config.spawn.regions !== undefined;
        const merged = {
            ...(systemOptions ?? {}),
            ...config.spawn,
            points: config.spawn.points ?? (hasLocalSources ? [] : systemOptions?.points ?? []),
            regions: config.spawn.regions ?? (hasLocalSources ? [] : systemOptions?.regions ?? [])
        };
        return normalizeSpawnConfig(merged);
    }
    return systemOptions;
}

function sampleSpawnPosition(config, container, document, view, instances, eyeConfig) {
    const sources = [...config.points, ...config.regions];
    const existing = [...instances.values()].filter(instance => !instance.destroyed);
    const automaticAvoidance = config.avoidEyes === true
        ? Math.max(
            avoidanceDistance(config, eyeConfig),
            existing.reduce((maximum, instance) => Math.max(maximum, instance.engine.size), 0) * 1.5
        )
        : 0;
    let best = null;
    let bestScore = -Infinity;

    for (let attempt = 0; attempt < config.attempts; attempt += 1) {
        const source = weightedChoice(sources);
        let candidate;

        if (source.type === "point") {
            const point = resolvePoint(source, container);
            const angle = Math.random() * Math.PI * 2;
            const radius = source.radius * Math.sqrt(Math.random());
            candidate = {
                position: { x: point.x + Math.cos(angle) * radius, y: point.y + Math.sin(angle) * radius },
                boundary: null,
                minDistance: source.minDistance === undefined ? avoidanceDistance(config, eyeConfig) : nonNegativeNumber(source.minDistance, "spawn point minDistance"),
                outside: source.outside
            };
        } else {
            const rect = resolveRegionRect(source, container, document, view);
            if (!rect) continue;
            const padding = source.padding;
            const width = rect.width - padding * 2;
            const height = rect.height - padding * 2;
            if (width <= 0 || height <= 0) continue;
            const x = rect.left + padding + biasedRandom(source.edgeBias) * width;
            const y = rect.top + padding + biasedRandom(source.edgeBias) * height;
            candidate = {
                position: { x, y },
                boundary: { ...source, rect, sourceElement: rect.sourceElement ?? null },
                minDistance: source.minDistance === 0 ? avoidanceDistance(config, eyeConfig) : source.minDistance,
                outside: source.outside
            };
        }

        const distances = existing.map(instance => distanceBetween(candidate.position, instance.engine.position));
        const nearest = distances.length ? Math.min(...distances) : Infinity;
        const minDistance = Math.max(candidate.minDistance, automaticAvoidance);
        const edgeDistance = candidate.boundary
            ? Math.min(
                candidate.position.x - candidate.boundary.rect.left,
                candidate.boundary.rect.right - candidate.position.x,
                candidate.position.y - candidate.boundary.rect.top,
                candidate.boundary.rect.bottom - candidate.position.y
            )
            : 0;
        const score = nearest + edgeDistance * 0.01;

        if (score > bestScore) {
            best = candidate;
            bestScore = score;
        }
        if (nearest >= minDistance) return { position: candidate.position, boundary: candidate.boundary };
    }

    if (!best) throw new Error("No valid spawn position could be sampled from the configured points or regions.");
    return { position: best.position, boundary: best.boundary };
}

function avoidanceDistance(config, eyeConfig) {
    if (typeof config.avoidEyes === "number") return Math.max(config.minDistance, config.avoidEyes);
    if (config.avoidEyes === true) {
        const virtualSize = Number(eyeConfig.size ?? 100);
        return Math.max(config.minDistance, virtualSize * 1.5);
    }
    return config.minDistance;
}

function resolvePoint(point, container) {
    if (point.space === "container") return { x: point.x, y: point.y };
    const rect = container.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    return {
        x: point.x - rect.left + (container.scrollLeft ?? 0) - (container.clientLeft ?? 0),
        y: point.y - rect.top + (container.scrollTop ?? 0) - (container.clientTop ?? 0)
    };
}

function resolveRegionRect(region, container, document, view) {
    let area = region.area;
    if (typeof area === "string") area = document.querySelector(area);
    if (area && typeof area.getBoundingClientRect === "function") {
        if (!elementIsVisible(area, document, view)) return null;
        const rect = area.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect?.() ?? { left: 0, top: 0 };
        const left = rect.left - containerRect.left + (container.scrollLeft ?? 0) - (container.clientLeft ?? 0);
        const top = rect.top - containerRect.top + (container.scrollTop ?? 0) - (container.clientTop ?? 0);
        return validateRect({ left, top, width: rect.width, height: rect.height, sourceElement: area });
    }
    if (!area || typeof area !== "object" || Array.isArray(area)) throw new TypeError("Spawn region area must be an element, selector, or rectangle.");
    const x = area.x ?? area.left;
    const y = area.y ?? area.top;
    const width = area.width ?? (area.right !== undefined ? area.right - x : undefined);
    const height = area.height ?? (area.bottom !== undefined ? area.bottom - y : undefined);
    const space = normalizeSpace(area.space ?? "viewport");
    let left = x;
    let top = y;
    if (space === "viewport") {
        const containerRect = container.getBoundingClientRect?.() ?? { left: 0, top: 0 };
        left = x - containerRect.left + (container.scrollLeft ?? 0) - (container.clientLeft ?? 0);
        top = y - containerRect.top + (container.scrollTop ?? 0) - (container.clientTop ?? 0);
    }
    return validateRect({ left, top, width, height, sourceElement: null });
}

function resolveBoundaryRect(boundary, container, document, view) {
    return resolveRegionRect(boundary, container, document, view);
}

function validateRect(rect) {
    for (const key of ["left", "top", "width", "height"]) {
        if (!Number.isFinite(rect[key])) throw new TypeError(`Spawn region ${key} must be a finite number.`);
    }
    if (rect.width <= 0 || rect.height <= 0) throw new RangeError("Spawn region must have a positive width and height.");
    return { ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height };
}

function weightedChoice(items) {
    const total = items.reduce((sum, item) => sum + item.weight, 0);
    let value = Math.random() * total;
    for (const item of items) {
        value -= item.weight;
        if (value <= 0) return item;
    }
    return items[items.length - 1];
}

function biasedRandom(bias) {
    const uniform = Math.random();
    if (bias <= 0) return uniform;
    const centered = (Math.random() + Math.random()) / 2;
    return uniform * (1 - bias) + centered * bias;
}

function distanceBetween(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

function pointInside(point, rect, width, height) {
    const halfWidth = width / 2;
    const halfHeight = height / 2;
    return point.x - halfWidth >= rect.left && point.x + halfWidth <= rect.right &&
        point.y - halfHeight >= rect.top && point.y + halfHeight <= rect.bottom;
}

function clampPointToRect(point, rect, width, height) {
    const halfWidth = Math.min(width / 2, rect.width / 2);
    const halfHeight = Math.min(height / 2, rect.height / 2);
    return {
        x: clamp(point.x, rect.left + halfWidth, rect.right - halfWidth),
        y: clamp(point.y, rect.top + halfHeight, rect.bottom - halfHeight)
    };
}

function elementIsVisible(element, document, view) {
    if (!element) return false;
    if (element.isConnected === false) return false;
    let current = element;
    while (current && current !== document) {
        if (current.hidden || current.getAttribute?.("aria-hidden") === "true") return false;
        if (typeof view.getComputedStyle === "function") {
            const style = view.getComputedStyle(current);
            if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || Number(style.opacity) === 0) return false;
        }
        current = current.parentElement;
    }
    const rect = element.getBoundingClientRect?.();
    if (rect && (rect.width <= 0 || rect.height <= 0)) return false;
    return true;
}

function normalizeOutsideBehavior(value) {
    if (!["clamp", "hide", "remove", "ignore"].includes(value)) {
        throw new RangeError('Spawn outside behavior must be "clamp", "hide", "remove", or "ignore".');
    }
    return value;
}

function normalizeSpace(value) {
    if (value !== "viewport" && value !== "container") throw new RangeError('Spawn coordinates must use "viewport" or "container" space.');
    return value;
}

function resolveContainer(container) {
    if (typeof container === "string") {
        if (typeof document === "undefined") return null;
        return document.querySelector(container);
    }
    if (!container || typeof container.appendChild !== "function" || !container.ownerDocument) return null;
    return container;
}

function finiteValue(value, label) {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new TypeError(`${label} must be a finite number.`);
    return number;
}

function positiveValue(value, label) {
    const number = finiteValue(value, label);
    if (number <= 0) throw new RangeError(`${label} must be greater than zero.`);
    return number;
}

function nonNegativeNumber(value, label) {
    const number = finiteValue(value, label);
    if (number < 0) throw new RangeError(`${label} must be zero or greater.`);
    return number;
}

function boundedNumber(value, minimum, maximum, label) {
    const number = finiteValue(value, label);
    if (number < minimum || number > maximum) throw new RangeError(`${label} must be between ${minimum} and ${maximum}.`);
    return number;
}

function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
}
