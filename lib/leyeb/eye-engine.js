export function createEyeLibrary(rawDataset, libraryOptions = {}) {
    if (!libraryOptions || typeof libraryOptions !== "object" || Array.isArray(libraryOptions)) {
        throw new TypeError("Eye library options must be an object.");
    }

    const dataset = prepareDataset(rawDataset);
    const resolvedPoseIndex = normalizePoseIndex(libraryOptions.poseIndex, dataset);
    const maxGazeMagnitude = dataset.reduce((maximum, record) => Math.max(maximum, record.pose.distance), 0);
    const options = normalizeLibraryOptions(libraryOptions, dataset.length);
    let automaticSeed = 1;
    class Eye {
        static spawn(config = {}) {
            return new Eye(config);
        }
        static get dataset() {
            return dataset;
        }
        constructor(config = {}) {
            if (!config || typeof config !== "object" || Array.isArray(config)) {
                throw new TypeError("Eye configuration must be an object.");
            }

            this.position = normalizePoint(config.position) ?? { x: 0, y: 0 };
            this.rotationDeg = normalizeRotationDeg(config.rotationDeg, 0);
            if (config.width !== undefined || config.height !== undefined) {
                throw new TypeError("Eye dimensions are derived from the source image. Use size to control the virtual scale.");
            }
            this.size = positiveNumber(config.size, 100, "eye size");
            this.spawnSpeed = Math.max(1, finiteNumber(config.spawnSpeed, 1.5, "spawn speed"));
            this.smoothness = clamp(Math.round(finiteNumber(config.smoothness, 10, "smoothness")), 1, dataset.length);
            this.speed = Math.max(0.01, finiteNumber(config.speed, 1, "movement speed"));
            this.movementSamples = clamp(Math.round(finiteNumber(config.movement?.samples ?? options.movementSamples, this.smoothness, "movement samples")), 1, dataset.length);
            this.movementInterrupt = config.movementInterrupt ?? options.movementInterrupt;

            if (!["blend", "finish", "retarget"].includes(this.movementInterrupt)) {
                throw new RangeError("movementInterrupt must be blend, finish, or retarget.");
            }

            this.state = config.state ?? "tracking";
            this.behavior = normalizeBehavior(this.state);
            this.target = normalizePoint(config.target);
            this.dazeTarget = normalizePoint(config.dazeTarget);
            this.poi = normalizePoi(config.poi);
            this.rng = mulberry32(config.seed ?? automaticSeed++);

            const personality = config.personality ?? {};
            if (!personality || typeof personality !== "object" || Array.isArray(personality)) {
                throw new TypeError("Eye personality must be an object.");
            }
            const attentionMin = Math.max(0, finiteNumber(personality.attentionSpanMin, 1800, "minimum attention span"));
            const attentionMax = Math.max(attentionMin, finiteNumber(personality.attentionSpanMax, 4500, "maximum attention span"));

            this.personality = {
                blinkRate: Math.max(0.01, finiteNumber(personality.blinkRate, randomRange(this.rng, 0.78, 1.28), "blink rate")),
                curveStyle: Math.max(0, finiteNumber(personality.curveStyle, randomRange(this.rng, 0.7, 1.3), "curve style")),
                attentionSpan: [attentionMin, attentionMax]
            };

            this.distractedDuration = this.getDistractedDuration();
            this.distractedPoint = null;
            this.currentRecord = dataset[Math.floor(this.rng() * dataset.length)];
            this.currentVector = cloneVector(this.currentRecord.vector);
            this.desiredVector = cloneVector(this.currentVector);
            this.pathTargetVector = cloneVector(this.currentVector);
            this.movementFrames = [];
            this.movementCursor = 0;
            this.moveAccumulator = 0;
            this.isMoving = false;
            this.blinking = normalizeBlinkingConfig(options.blinking, config.blinking ?? {});
            this.blinkFrames = [];
            this.blinkCursor = -1;
            this.blinkElapsedMs = 0;
            this.blinkDurationMs = 0;
            this.lastBlinkAt = null;
            this.behaviorClock = 0;
            this.lastBehavior = this.behavior;
            this.lifecycle = options.spawnFrames.length ? "spawning" : "alive";
            this.animation = this.lifecycle === "spawning" ? "spawning" : "normal";
            this.lifecycleFrames = buildLifecycleFrames(options.spawnFrames, this.spawnSpeed);
            this.popFrames = buildLifecycleFrames(options.popFrames, this.spawnSpeed);
            this.lifecycleCursor = 0;
            this.lifecycleAccumulator = 0;
            this.lastTime = null;
            this.nextBlinkAt = null;
            this.blinkEnabled = this.blinking.enabled;
            this.blinkPaused = false;
            this.remainingBlinkDelayMs = null;

            if (config.target || config.dazeTarget || config.poi) {
                this.prime(config);
            }
        }
        update(input = {}, now = performanceNow()) {
            if (!input || typeof input !== "object" || Array.isArray(input)) {
                throw new TypeError("Eye update input must be an object.");
            }

            now = finiteNumber(now, performanceNow(), "animation timestamp");

            if (this.lifecycle === "dead") return this.currentFrame;

            const dt = this.lastTime === null
                ? 0
                : Math.min(Math.max((now - this.lastTime) / 1000, 0), 0.1);

            this.lastTime = now;

            if (this.nextBlinkAt === null && this.blinkEnabled) {
                this.scheduleNextBlink(now);
            }

            if (input.position !== undefined) {
                this.position = normalizePoint(input.position) ?? this.position;
            }
            if (input.width !== undefined || input.height !== undefined) {
                throw new TypeError("Eye dimensions are derived from the source image. Use size to control the virtual scale.");
            }
            if (input.size !== undefined) this.setSize(input.size);
            if (input.rotationDeg !== undefined) {
                this.rotationDeg = normalizeRotationDeg(input.rotationDeg, this.rotationDeg);
            }
            if (input.target !== undefined) this.target = normalizePoint(input.target);
            if (input.dazeTarget !== undefined) this.dazeTarget = normalizePoint(input.dazeTarget);
            if (input.poi !== undefined) this.poi = normalizePoi(input.poi);
            if (input.state !== undefined) this.setState(input.state);

            this.behavior = normalizeBehavior(this.state, this.behavior);

            if (this.behavior !== this.lastBehavior) {
                if (this.behavior === "distracted") {
                    this.distractedPoint = null;
                    this.distractedDuration = this.getDistractedDuration();
                }
                if (this.lastBehavior === "distracted") this.distractedPoint = null;
                this.behaviorClock = 0;
                this.lastBehavior = this.behavior;
            }

            this.advanceLifecycle(dt);

            if (this.lifecycle === "dead") return this.currentFrame;

            if (this.lifecycle === "alive") {
                this.behaviorClock += dt;
                this.advanceBehavior();
                this.maybeBlink(now);
                this.advanceBlink(dt);
                this.advanceMovement(dt);
            }

            return this.currentFrame;
        }
        getDistractedDuration() {
            const span = this.personality.attentionSpan;
            if (!Array.isArray(span) || span.length < 2) return 3000;
            return randomRange(this.rng, span[0], Math.max(span[0], span[1]));
        }
        setState(nextState) {
            this.state = nextState;

            if (nextState === "blinking") this.startBlink();
            else if (nextState === "opening") this.startBlink("open");
            else if (nextState === "closing") this.startBlink("close");

            return this;
        }
        setTarget(target) {
            this.target =
                normalizePoint(target);
            return this;
        }
        setPosition(position) {
            const next = normalizePoint(position);
            if (next) {
                this.position =
                    next;
            }
            return this;
        }
        getDimensions(record = this.visibleRecord) {
            const aspectRatio = Number.isFinite(record?.aspectRatio) && record.aspectRatio > 0
                ? record.aspectRatio
                : 1;
            if (aspectRatio >= 1) {
                return { width: this.size, height: this.size / aspectRatio };
            }
            return { width: this.size * aspectRatio, height: this.size };
        }
        setSize(size) {
            this.size = positiveNumber(size, this.size, "eye size");
            return this;
        }
        setRotation(rotationDeg) {
            this.rotationDeg = normalizeRotationDeg(rotationDeg, this.rotationDeg);
            return this;
        }
        setBehavior(behavior) {
            this.setState(behavior);
            return this;
        }
        setSpeed(speed) {
            this.speed = Math.max(0.01, finiteNumber(speed, this.speed, "movement speed"));
            return this;
        }
        setBlinking(enabled) {
            this.blinkEnabled = Boolean(enabled);
            this.blinking.enabled = this.blinkEnabled;
            this.remainingBlinkDelayMs = null;
            if (!this.blinkEnabled || this.blinkPaused) {
                this.nextBlinkAt = Infinity;
            } else if (this.lifecycle === "alive") {
                this.scheduleNextBlink(this.lastTime ?? performanceNow());
            }
            return this;
        }
        pauseBlinking(now = this.lastTime ?? performanceNow()) {
            if (this.blinkPaused) return this;
            now = finiteNumber(now, this.lastTime ?? performanceNow(), "animation timestamp");
            this.blinkPaused = true;
            if (this.blinkCursor < 0 && Number.isFinite(this.nextBlinkAt)) {
                this.remainingBlinkDelayMs = Math.max(0, this.nextBlinkAt - now);
            }
            this.nextBlinkAt = Infinity;
            return this;
        }
        resumeBlinking(now = this.lastTime ?? performanceNow()) {
            if (!this.blinkPaused) return this;
            now = finiteNumber(now, this.lastTime ?? performanceNow(), "animation timestamp");
            this.blinkPaused = false;
            if (!this.blinkEnabled) {
                this.remainingBlinkDelayMs = null;
                this.nextBlinkAt = Infinity;
            } else if (this.blinkCursor >= 0) {
                this.nextBlinkAt = Infinity;
            } else {
                this.scheduleNextBlink(now);
            }
            return this;
        }
        setBlinkConfig(config = {}) {
            this.blinking = normalizeBlinkingConfig(this.blinking, config ?? {});
            this.blinkEnabled = this.blinking.enabled;
            this.remainingBlinkDelayMs = null;
            if (!this.blinkEnabled || this.blinkPaused) {
                this.nextBlinkAt = Infinity;
            } else if (this.blinkCursor < 0) {
                this.scheduleNextBlink(this.lastTime ?? performanceNow());
            }
            return this;
        }
        blink() {
            this.startBlink("blink");
            return this;
        }
        open() {
            this.startBlink("open");
            return this;
        }
        close() {
            this.startBlink("close");
            return this;
        }
        setDazeTarget(target) {
            const next = normalizePoint(target);
            if (next) {
                this.dazeTarget =
                    next;
            }
            return this;
        }
        setPoi(poi) {
            this.poi =
                normalizePoi(poi);
            this.distractedPoint =
                null;
            this.behaviorClock =
                0;
            return this;
        }
        prime(input = {}) {
            if (input.position !==
                undefined) {
                this.position =
                    normalizePoint(input.position) ||
                        this.position;
            }
            if (input.target !==
                undefined) {
                this.target =
                    normalizePoint(input.target);
            }
            if (input.dazeTarget !==
                undefined) {
                this.dazeTarget =
                    normalizePoint(input.dazeTarget);
            }
            if (input.poi !==
                undefined) {
                this.poi =
                    normalizePoi(input.poi);
            }
            if (input.state !==
                undefined) {
                this.setState(input.state);
            }
            this.behavior =
                normalizeBehavior(this.state, this.behavior);
            let desiredVector = null;
            if (this.behavior ===
                "tracking") {
                desiredVector =
                    vectorForTarget(this.position, this.target, this.size, maxGazeMagnitude, this.visibleRecord.vector, this.rotationDeg);
            }
            else if (this.behavior ===
                "dazing") {
                desiredVector =
                    vectorForTarget(this.position, this.dazeTarget, this.size, maxGazeMagnitude, this.visibleRecord.vector, this.rotationDeg);
            }
            else if (this.behavior ===
                "distracted") {
                this.distractedPoint =
                    chooseDifferentPoi(this.poi, null, this.rng);
                this.behaviorClock =
                    0;
                this.distractedDuration =
                    this.getDistractedDuration();
                desiredVector =
                    vectorForTarget(this.position, this.distractedPoint, this.size, maxGazeMagnitude, this.visibleRecord.vector, this.rotationDeg);
            }
            if (!desiredVector) {
                return this;
            }
            const record = this.select(desiredVector, null, this.visibleRecord);
            if (record) {
                this.currentRecord =
                    record;
                this.currentVector =
                    cloneVector(record.vector);
                this.desiredVector =
                    cloneVector(record.vector);
                this.pathTargetVector =
                    cloneVector(record.vector);
            }
            return this;
        }
        despawn() {
            if (this.lifecycle ===
                "dead" ||
                this.lifecycle ===
                    "despawning") {
                return;
            }
            if (!this.lifecycleFrames.length) {
                this.lifecycle =
                    "dead";
                this.animation =
                    "dead";
                return;
            }
            this.lifecycle =
                "despawning";
            this.animation =
                "despawning";
            this.lifecycleFrames =
                buildLifecycleFrames(options.spawnFrames, this.spawnSpeed, true);
            this.lifecycleCursor =
                0;
            this.lifecycleAccumulator =
                0;
        }
        pop() {
            if (this.lifecycle ===
                "dead") {
                return;
            }
            if (!this.popFrames.length) {
                this.despawn();
                return;
            }
            this.lifecycle =
                "popping";
            this.animation =
                "popping";
            this.lifecycleFrames =
                this.popFrames;
            this.lifecycleCursor =
                0;
            this.lifecycleAccumulator =
                0;
        }
        get visibleRecord() {
            if (this.blinkCursor >= 0) return this.blinkFrames[this.blinkCursor] ?? this.currentRecord;
            if (this.movementFrames.length) return this.movementFrames[this.movementCursor] ?? this.currentRecord;
            return this.currentRecord;
        }

        get currentFrame() {
            if (["spawning", "despawning", "popping"].includes(this.lifecycle)) {
                const frame = this.lifecycleFrames[Math.min(Math.floor(this.lifecycleCursor), this.lifecycleFrames.length - 1)];
                if (frame) {
                    return {
                        id: frame.id ?? null,
                        src: frame.src,
                        x: this.position.x,
                        y: this.position.y,
                        position: { x: this.position.x, y: this.position.y },
                        rotationDeg: this.rotationDeg,
                        size: this.size,
                        aspectRatio: validAspectRatio(frame.aspectRatio),
                        opacity: 1,
                        scale: 1,
                        openness: frame.openness ?? null,
                        behavior: this.behavior,
                        animation: this.animation,
                        lifecycle: this.lifecycle
                    };
                }
            }

            const record = this.visibleRecord;
            return {
                id: record.id,
                src: record.src,
                x: this.position.x,
                y: this.position.y,
                position: { x: this.position.x, y: this.position.y },
                rotationDeg: this.rotationDeg,
                size: this.size,
                aspectRatio: validAspectRatio(record.aspectRatio),
                opacity: 1,
                scale: 1,
                openness: record.openness,
                behavior: this.behavior,
                animation: this.animation,
                lifecycle: this.lifecycle
            };
        }
        advanceLifecycle(dt) {
            if (!["spawning", "despawning", "popping"].includes(this.lifecycle)) return;
            if (!this.lifecycleFrames.length) return;

            this.lifecycleAccumulator += dt * 1000 / options.spawnFrameMs;

            while (this.lifecycleAccumulator >= 1) {
                this.lifecycleAccumulator -= 1;

                if (this.lifecycleCursor < this.lifecycleFrames.length - 1) {
                    this.lifecycleCursor += 1;
                    continue;
                }

                const finished = this.lifecycle;
                this.lifecycle = finished === "spawning" ? "alive" : "dead";
                this.animation = this.lifecycle === "alive" ? "normal" : "dead";
                return;
            }
        }
        advanceBehavior() {
            let desiredVector = null;
            if (this.behavior ===
                "tracking") {
                desiredVector =
                    vectorForTarget(this.position, this.target, this.size, maxGazeMagnitude, this.visibleRecord.vector, this.rotationDeg);
            }
            else if (this.behavior ===
                "dazing") {
                desiredVector =
                    vectorForTarget(this.position, this.dazeTarget, this.size, maxGazeMagnitude, this.visibleRecord.vector, this.rotationDeg);
            }
            else if (this.behavior ===
                "distracted") {
                if (!this.poi.length) {
                    return;
                }
                if (!this.distractedPoint) {
                    this.distractedPoint =
                        chooseDifferentPoi(this.poi, this.distractedPoint, this.rng);
                    this.behaviorClock =
                        0;
                }
                if (this.behaviorClock >=
                    this.distractedDuration) {
                    const previousPoint = this.distractedPoint;
                    this.distractedPoint =
                        chooseDifferentPoi(this.poi, previousPoint, this.rng);
                    this.behaviorClock =
                        0;
                    this.distractedDuration =
                        this.getDistractedDuration();
                }
                desiredVector =
                    vectorForTarget(this.position, this.distractedPoint, this.size, maxGazeMagnitude, this.visibleRecord.vector, this.rotationDeg);
            }
            if (!desiredVector) {
                return;
            }
            this.desiredVector =
                cloneVector(desiredVector);
            if (this.blinkCursor >= 0) return;
            const change = gazeDifference(this.pathTargetVector, this.desiredVector);
            if (change.angleDeg <=
                options.deadZoneAngleDeg &&
                change.distance <=
                    options.deadZoneDistance) {
                return;
            }
            if (this.isMoving) {
                if (this.movementInterrupt ===
                    "finish") {
                    return;
                }
                if (this.movementInterrupt ===
                    "retarget") {
                    if (change.angleDeg <
                        options.retargetAngleDeg &&
                        change.distance <
                            options.retargetDistance) {
                        return;
                    }
                    this.startMovement(this.desiredVector);
                    return;
                }
                if (this.movementInterrupt ===
                    "blend") {
                    if (change.angleDeg <
                        options.retargetAngleDeg &&
                        change.distance <
                            options.retargetDistance) {
                        return;
                    }
                    this.startMovement(this.desiredVector);
                }
            }
            else {
                this.startMovement(this.desiredVector);
            }
        }
        startMovement(endVector) {
            if (this.blinkCursor >= 0) return;

            const visible = this.visibleRecord;
            this.currentRecord = visible;
            this.currentVector = cloneVector(visible.vector);

            const start = cloneVector(this.currentVector);
            const end = cloneVector(endVector);
            const change = gazeDifference(start, end);

            if (change.angleDeg <= options.deadZoneAngleDeg && change.distance <= options.deadZoneDistance) {
                this.desiredVector = cloneVector(end);
                this.pathTargetVector = cloneVector(end);
                return;
            }

            const bend = randomRange(this.rng, 0, Math.min(options.curveMaxDeg, options.curveMaxDeg * this.personality.curveStyle));
            const control = bezierControl(start, end, bend * (this.rng() < 0.5 ? -1 : 1));
            const steps = this.movementSamples;
            const frames = [];
            let previous = visible;

            for (let index = 1; index <= steps; index += 1) {
                const desired = quadraticBezier(start, control, end, index / steps);
                const record = this.select(desired, null, previous);
                frames.push(record);
                previous = record;
            }

            this.movementFrames = frames;
            this.pathTargetVector = cloneVector(end);
            this.desiredVector = cloneVector(end);
            this.movementCursor = 0;
            this.moveAccumulator = 0;
            this.isMoving = true;
            this.animation = "moving";
        }
        advanceMovement(dt) {
            if (!this.isMoving ||
                !this.movementFrames.length ||
                this.blinkCursor >= 0) {
                return;
            }
            this.moveAccumulator +=
                (dt *
                    1000 *
                    this.speed) /
                    options.movementFrameMs;
            while (this.moveAccumulator >= 1 &&
                this.movementCursor <
                    this.movementFrames.length -
                        1) {
                this.moveAccumulator -=
                    1;
                this.movementCursor +=
                    1;
                this.currentRecord =
                    this.movementFrames[this.movementCursor];
                this.currentVector =
                    cloneVector(this.currentRecord.vector);
            }
            if (this.movementCursor >=
                this.movementFrames.length -
                    1) {
                this.currentRecord =
                    this.movementFrames[this.movementFrames.length -
                        1];
                this.currentVector =
                    cloneVector(this.currentRecord.vector);
                this.movementFrames =
                    [];
                this.movementCursor =
                    0;
                this.moveAccumulator =
                    0;
                this.isMoving =
                    false;
                this.animation =
                    "normal";
            }
        }
        maybeBlink(now) {
            if (!this.blinkEnabled ||
                this.lifecycle !== "alive" ||
                this.blinkCursor >= 0) {
                return;
            }
            if (this.nextBlinkAt !== null &&
                now >= this.nextBlinkAt) {
                this.startBlink();
            }
        }
        scheduleNextBlink(now) {
            if (!this.blinkEnabled) {
                this.remainingBlinkDelayMs = null;
                this.nextBlinkAt = Infinity;
                return;
            }
            if (this.remainingBlinkDelayMs === null) {
                this.remainingBlinkDelayMs = randomRange(this.rng, this.blinking.minDelayMs, this.blinking.maxDelayMs) *
                    this.personality.blinkRate;
            }
            if (this.blinkPaused) {
                this.nextBlinkAt = Infinity;
                return;
            }
            this.nextBlinkAt = now + this.remainingBlinkDelayMs;
            this.remainingBlinkDelayMs = null;
        }
        startBlink(mode = "blink") {
            if (this.lifecycle !== "alive" || this.blinkCursor >= 0) return;
            if (!["blink", "open", "close"].includes(mode)) {
                throw new RangeError("Blink mode must be blink, open, or close.");
            }

            const visible = this.visibleRecord;
            this.lastBlinkAt = this.lastTime ?? performanceNow();
            const gaze = cloneVector(visible.vector);
            const openness = clamp01(visible.openness ?? 1);
            const sampleCount = Math.max(3, Math.round(this.smoothness * this.blinking.samplesScale));
            const fullTimeline = buildBlinkTimeline(mode, sampleCount, this.blinking);
            const timeline = mode === "blink"
                ? trimBlinkTimeline(fullTimeline, openness)
                : fullTimeline;

            this.blinkFrames = buildBlinkFrames(this, gaze, timeline.samples, visible);
            if (!this.blinkFrames.length) return;

            this.blinkCursor = 0;
            this.blinkElapsedMs = 0;
            this.blinkDurationMs = timeline.durationMs;
            this.animation = mode === "blink" ? "blinking" : mode;
            this.nextBlinkAt = Infinity;
        }
        get debugState() {
            return {
                lifecycle: this.lifecycle,
                behavior: this.behavior,
                animation: this.animation,
                isMoving: this.isMoving,
                isBlinking: this.blinkCursor >= 0,
                blinkPaused: this.blinkPaused,
                remainingBlinkDelayMs: this.remainingBlinkDelayMs,
                currentEye: this.visibleRecord?.id ?? null,
                currentOpenness: this.visibleRecord?.openness ?? null,
                nextBlinkAt: this.nextBlinkAt,
                lastBlinkAt: this.lastBlinkAt
            };
        }
        advanceBlink(dt) {
            if (this.blinkCursor < 0 ||
                !this.blinkFrames.length) {
                return;
            }
            const blinkSpeed = Math.max(0.01, Number(this.blinking.speed ??
                1));
            this.blinkElapsedMs +=
                dt *
                    1000 *
                    blinkSpeed;
            const progress = this.blinkDurationMs > 0
                ? clamp01(this.blinkElapsedMs /
                    this.blinkDurationMs)
                : 1;
            const index = Math.min(this.blinkFrames.length - 1, Math.floor(progress *
                this.blinkFrames.length));
            this.blinkCursor =
                index;
            if (progress >= 1) {
                this.blinkFrames = [];
                this.blinkCursor = -1;
                this.blinkElapsedMs = 0;
                this.blinkDurationMs = 0;
                this.animation =
                    "normal";
                this.scheduleNextBlink(this.lastTime ??
                    performanceNow());
            }
        }
        select(vector, openness = null, previous = null, mode = "movement") {
            return defaultSelectFrame(dataset, vector, openness, {
                thresholdDeg: options.directionThresholdDeg,
                directionCandidateCount: options.directionCandidateCount,
                current: previous ||
                    this.visibleRecord,
                mode,
                poseIndex: resolvedPoseIndex
            });
        }
    }
    return Eye;
}
function normalizeLibraryOptions(input, datasetSize) {
    const defaults = {
        directionThresholdDeg: 18,
        deadZoneAngleDeg: 4,
        deadZoneDistance: 0.06,
        retargetAngleDeg: 10,
        retargetDistance: 0.12,
        curveMaxDeg: 45,
        movementFrameMs: 55,
        movementInterrupt: "blend",
        movementSamples: null,
        blinking: {
            enabled: true,
            minDelayMs: 2200,
            maxDelayMs: 5200,
            closeMs: 1250,
            closedMs: 500,
            openMs: 1000,
            samplesScale: 1
        },
        spawnFrames: [],
        popFrames: [],
        spawnFrameMs: 250,
        directionCandidateCount: 12
    };

    const options = {
        directionThresholdDeg: input.directionThresholdDeg ?? defaults.directionThresholdDeg,
        deadZoneAngleDeg: input.deadZoneAngleDeg ?? defaults.deadZoneAngleDeg,
        deadZoneDistance: input.deadZoneDistance ?? defaults.deadZoneDistance,
        retargetAngleDeg: input.retargetAngleDeg ?? defaults.retargetAngleDeg,
        retargetDistance: input.retargetDistance ?? defaults.retargetDistance,
        curveMaxDeg: input.curveMaxDeg ?? defaults.curveMaxDeg,
        movementFrameMs: input.movementFrameMs ?? defaults.movementFrameMs,
        movementInterrupt: input.movementInterrupt ?? defaults.movementInterrupt,
        movementSamples: input.movementSamples ?? null,
        blinking: normalizeBlinkingConfig(defaults.blinking, input.blinking ?? {}),
        spawnFrames: input.spawnFrames ?? [],
        popFrames: input.popFrames ?? [],
        spawnFrameMs: input.spawnFrameMs ?? defaults.spawnFrameMs,
        directionCandidateCount: input.directionCandidateCount ?? defaults.directionCandidateCount
    };

    for (const key of ["spawnFrames", "popFrames"]) {
        if (!Array.isArray(options[key])) throw new TypeError(`${key} must be an array.`);
        for (const frame of options[key]) {
            if (!frame || typeof frame.src !== "string" || !frame.src.trim()) {
                throw new TypeError(`${key} must contain frames with image URLs.`);
            }
        }
    }

    options.directionThresholdDeg = clamp(finiteNumber(options.directionThresholdDeg, 18, "direction threshold"), 0, 180);
    options.deadZoneAngleDeg = clamp(finiteNumber(options.deadZoneAngleDeg, 4, "dead-zone angle"), 0, 180);
    options.deadZoneDistance = Math.max(0, finiteNumber(options.deadZoneDistance, 0.06, "dead-zone distance"));
    options.retargetAngleDeg = clamp(finiteNumber(options.retargetAngleDeg, 10, "retarget angle"), 0, 180);
    options.retargetDistance = Math.max(0, finiteNumber(options.retargetDistance, 0.12, "retarget distance"));
    options.curveMaxDeg = clamp(finiteNumber(options.curveMaxDeg, 45, "curve angle"), 0, 89);
    options.movementFrameMs = Math.max(1, finiteNumber(options.movementFrameMs, 55, "movement frame duration"));
    options.spawnFrameMs = Math.max(1, finiteNumber(options.spawnFrameMs, 250, "spawn frame duration"));
    options.directionCandidateCount = clamp(
        Math.round(finiteNumber(options.directionCandidateCount, 12, "direction candidate count")),
        1,
        datasetSize
    );

    if (options.movementSamples !== null) {
        options.movementSamples = clamp(
            Math.round(finiteNumber(options.movementSamples, 10, "movement samples")),
            1,
            datasetSize
        );
    }

    if (!["blend", "finish", "retarget"].includes(options.movementInterrupt)) {
        throw new RangeError("movementInterrupt must be blend, finish, or retarget.");
    }

    return options;
}
function finiteNumber(value, fallback, label) {
    const number = Number(value ?? fallback);
    if (!Number.isFinite(number)) throw new TypeError(`${label} must be a finite number.`);
    return number;
}

function positiveNumber(value, fallback, label) {
    const number = finiteNumber(value, fallback, label);
    if (number <= 0) throw new RangeError(`${label} must be greater than zero.`);
    return number;
}
function validAspectRatio(value) {
    return Number.isFinite(value) && value > 0 ? value : 1;
}

function prepareDataset(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
        throw new TypeError("Eye dataset must be a non-empty array.");
    }

    const ids = new Set();

    return rows.map((row, index) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) {
            throw new TypeError(`Invalid eye dataset record at index ${index}.`);
        }

        const id = typeof row.id === "string" && row.id.trim() ? row.id : `eye_${index}`;
        if (ids.has(id)) throw new Error(`Duplicate eye dataset id: ${id}`);
        ids.add(id);

        if (typeof row.src !== "string" || !row.src.trim()) {
            throw new Error(`Eye dataset record ${id} has no image path.`);
        }

        const validateCoordinate = (point, label) => {
            if (!Array.isArray(point) || point.length !== 2 || !point.every(value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1)) {
                throw new Error(`Eye dataset record ${id} has invalid ${label} coordinates.`);
            }
            return point;
        };

        const pupil = validateCoordinate(row.pupil, "pupil");
        const gaze = validateCoordinate(row.gaze, "gaze");
        const openness = row.openness ?? 1;
        if (typeof openness !== "number" || !Number.isFinite(openness) || openness < 0 || openness > 1) {
            throw new Error(`Eye dataset record ${id} has invalid openness.`);
        }

        const aspectRatio = row.aspectRatio ?? 1;
        if (typeof aspectRatio !== "number" || !Number.isFinite(aspectRatio) || aspectRatio <= 0) {
            throw new Error(`Eye dataset record ${id} has an invalid aspect ratio.`);
        }

        const x = gaze[0] - pupil[0];
        const y = gaze[1] - pupil[1];
        const distance = Math.hypot(x, y);
        const vector = distance > 1e-9 ? { x, y, magnitude: distance } : { x: 0, y: 0, magnitude: 0 };

        return {
            ...row,
            id,
            pupil: [...pupil],
            gaze: [...gaze],
            openness,
            aspectRatio,
            vector,
            pose: { angle: Math.atan2(y, x), distance }
        };
    });
}
function normalizePoseIndex(rawIndex, dataset) {
    if (!rawIndex ||
        rawIndex.version !== 1 ||
        rawIndex.angleSectorCount !== 16 ||
        !rawIndex.bins ||
        typeof rawIndex.bins !== "object") {
        return null;
    }
    const byId = new Map(dataset.map(record => [record.id, record]));
    const seen = new Set();
    const buckets = Array.from({ length: 16 }, () => []);
    for (let bin = 0; bin < 16; bin += 1) {
        const ids = rawIndex.bins[String(bin)];
        if (!Array.isArray(ids)) {
            return null;
        }
        for (const id of ids) {
            const record = byId.get(id);
            if (!record || seen.has(id)) {
                return null;
            }
            const recordAngleDegrees = (record.pose.angle * 180 / Math.PI + 360) % 360;
            const expectedBin = Math.floor(recordAngleDegrees / 22.5) % 16;
            if (expectedBin !== bin) {
                return null;
            }
            seen.add(id);
            buckets[bin].push(record);
        }
    }
    if (seen.size !== dataset.length) {
        return null;
    }
    return buckets;
}
function defaultSelectFrame(dataset, desiredVector, desiredOpenness, ctx) {
    const desired = desiredVector || {
        x: 0,
        y: 0,
        magnitude: 0
    };
    const desiredMagnitude = Number(desired.magnitude ??
        Math.hypot(desired.x, desired.y));
    if (desiredMagnitude < 1e-8) {
        let centered = [...dataset];
        centered.sort((a, b) => {
            const distanceA = a.pose.distance;
            const distanceB = b.pose.distance;
            if (Math.abs(distanceA -
                distanceB) > 1e-6) {
                return (distanceA -
                    distanceB);
            }
            if (desiredOpenness != null) {
                return (opennessDifference(a, desiredOpenness) -
                    opennessDifference(b, desiredOpenness));
            }
            return 0;
        });
        return centered[0];
    }
    const desiredAngle = Math.atan2(desired.y, desired.x);
    const threshold = deg(ctx.thresholdDeg ?? 18);
    let directionalPool = dataset;
    if (Array.isArray(ctx.poseIndex) &&
        ctx.poseIndex.length === 16) {
        const targetAngleDegrees = (desiredAngle * 180 / Math.PI + 360) % 360;
        const targetBin = Math.floor(targetAngleDegrees / 22.5) % 16;
        const sectorWidthDegrees = 22.5;
        const neighbourRadius = Math.min(8, Math.ceil(Math.max(0, ctx.thresholdDeg ?? 18) /
            sectorWidthDegrees));
        const binIndexes = [];
        for (let offset = -neighbourRadius; offset <= neighbourRadius; offset += 1) {
            binIndexes.push((targetBin + offset + 16) % 16);
        }
        directionalPool = [
            ...new Set(binIndexes.flatMap(index => ctx.poseIndex[index] || []))
        ];
        if (!directionalPool.length) {
            directionalPool = dataset;
        }
    }
    let candidates = directionalPool.filter(eye => angleDiff(eye.pose.angle, desiredAngle) <= threshold);
    if (!candidates.length) {
        candidates =
            [...dataset]
                .sort((a, b) => angleDiff(a.pose.angle, desiredAngle) -
                angleDiff(b.pose.angle, desiredAngle))
                .slice(0, Math.max(1, ctx.directionCandidateCount ??
                12));
    }
    candidates =
        candidates
            .sort((a, b) => angleDiff(a.pose.angle, desiredAngle) -
            angleDiff(b.pose.angle, desiredAngle))
            .slice(0, Math.max(1, ctx.directionCandidateCount ??
            12));
    if (ctx.mode === "blink") {
        const openness = desiredOpenness ??
            1;
        let pool = dataset;
        const opennessTolerance = openness <= 0.1
            ? 0.3
            : 0.16;
        const opennessCandidates = dataset.filter(record => Math.abs(record.openness -
            openness) <=
            opennessTolerance);
        if (opennessCandidates.length) {
            pool =
                opennessCandidates;
        }
        pool =
            [...pool].sort((a, b) => {
                const opennessA = Math.abs(a.openness -
                    openness);
                const opennessB = Math.abs(b.openness -
                    openness);
                if (Math.abs(opennessA -
                    opennessB) > 1e-6) {
                    return (opennessA -
                        opennessB);
                }
                const angleA = angleDiff(a.pose.angle, desiredAngle);
                const angleB = angleDiff(b.pose.angle, desiredAngle);
                if (Math.abs(angleA -
                    angleB) > 1e-6) {
                    return (angleA -
                        angleB);
                }
                const distanceA = Math.abs(a.pose.distance -
                    desiredMagnitude);
                const distanceB = Math.abs(b.pose.distance -
                    desiredMagnitude);
                if (Math.abs(distanceA -
                    distanceB) > 1e-6) {
                    return (distanceA -
                        distanceB);
                }
                return continuityScore(a, b, ctx.current);
            });
        return (pool[0] ??
            dataset[0]);
    }
    candidates.sort((a, b) => {
        const angleA = angleDiff(a.pose.angle, desiredAngle);
        const angleB = angleDiff(b.pose.angle, desiredAngle);
        if (Math.abs(angleA -
            angleB) > 1e-6) {
            return (angleA -
                angleB);
        }
        const distanceA = Math.abs(a.pose.distance -
            desiredMagnitude);
        const distanceB = Math.abs(b.pose.distance -
            desiredMagnitude);
        if (Math.abs(distanceA -
            distanceB) > 1e-6) {
            return (distanceA -
                distanceB);
        }
        return continuityScore(a, b, ctx.current);
    });
    return (candidates[0] ||
        dataset[0]);
}
function continuityScore(a, b, current) {
    if (!current) {
        return 0;
    }
    const aScore = poseDifference(a, current);
    const bScore = poseDifference(b, current);
    return (aScore -
        bScore);
}
function buildLifecycleFrames(frames, spawnSpeed, reverse = false) {
    if (!Array.isArray(frames) ||
        !frames.length) {
        return [];
    }
    const source = reverse
        ? [...frames].reverse()
        : frames.slice();
    const desiredCount = Math.max(2, Math.ceil(source.length /
        Math.max(1, spawnSpeed)));
    if (desiredCount >=
        source.length) {
        return source;
    }
    const result = [];
    for (let i = 0; i < desiredCount; i++) {
        const t = desiredCount === 1
            ? 0
            : i /
                (desiredCount -
                    1);
        const sourceIndex = Math.round(t *
            (source.length -
                1));
        result.push(source[sourceIndex]);
    }
    return result;
}
export function worldVectorToLocal(vector, rotationDeg = 0) {
    if (!vector || !Number.isFinite(vector.x) || !Number.isFinite(vector.y)) {
        throw new Error("worldVectorToLocal needs a finite {x, y} vector.");
    }
    const radians = normalizeRotationDeg(rotationDeg, 0) * Math.PI / 180;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    return {
        x: vector.x * cosine + vector.y * sine,
        y: -vector.x * sine + vector.y * cosine
    };
}
export function localVectorToWorld(vector, rotationDeg = 0) {
    if (!vector || !Number.isFinite(vector.x) || !Number.isFinite(vector.y)) {
        throw new Error("localVectorToWorld needs a finite {x, y} vector.");
    }
    const radians = normalizeRotationDeg(rotationDeg, 0) * Math.PI / 180;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    return {
        x: vector.x * cosine - vector.y * sine,
        y: vector.x * sine + vector.y * cosine
    };
}
function vectorForTarget(origin, target, size, maxGazeMagnitude, fallback, rotationDeg = 0) {
    if (!target) {
        return fallback;
    }
    const dx = target.x -
        origin.x;
    const dy = target.y -
        origin.y;
    const screenDistance = Math.hypot(dx, dy);
    if (screenDistance < 1e-9) {
        return {
            x: 0,
            y: 0,
            magnitude: 0
        };
    }
    const localDirection = worldVectorToLocal({ x: dx, y: dy }, rotationDeg);
    const directionX = localDirection.x / screenDistance;
    const directionY = localDirection.y / screenDistance;
    const intensity = 1 -
        Math.exp(-screenDistance /
            Math.max(1, size));
    const magnitude = intensity *
        maxGazeMagnitude;
    return {
        x: directionX *
            magnitude,
        y: directionY *
            magnitude,
        magnitude
    };
}
function choosePoi(poi, rng) {
    if (!poi.length) {
        return null;
    }
    return poi[Math.floor(rng() *
        poi.length)];
}
function chooseDifferentPoi(poi, previous, rng) {
    if (!poi.length) {
        return null;
    }
    if (poi.length === 1) {
        return poi[0];
    }
    for (let attempt = 0; attempt < 8; attempt++) {
        const candidate = choosePoi(poi, rng);
        if (!previous ||
            candidate.x !==
                previous.x ||
            candidate.y !==
                previous.y) {
            return candidate;
        }
    }
    const previousIndex = poi.findIndex(point => point.x ===
        previous.x &&
        point.y ===
            previous.y);
    return poi[(previousIndex +
        1) %
        poi.length];
}
function bezierControl(start, end, bendDegrees) {
    const dx = end.x -
        start.x;
    const dy = end.y -
        start.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-9) {
        return {
            x: start.x,
            y: start.y
        };
    }
    const midpointX = (start.x +
        end.x) / 2;
    const midpointY = (start.y +
        end.y) / 2;
    const normalX = -dy /
        length;
    const normalY = dx /
        length;
    const offset = Math.tan(deg(Math.abs(bendDegrees))) *
        length *
        0.5;
    const side = Math.sign(bendDegrees) || 1;
    return {
        x: midpointX +
            normalX *
                offset *
                side,
        y: midpointY +
            normalY *
                offset *
                side
    };
}
function quadraticBezier(start, control, end, t) {
    const u = 1 - t;
    return {
        x: u * u *
            start.x +
            2 * u * t *
                control.x +
            t * t *
                end.x,
        y: u * u *
            start.y +
            2 * u * t *
                control.y +
            t * t *
                end.y
    };
}
function gazeDifference(a, b) {
    const aMagnitude = a?.magnitude ??
        Math.hypot(a?.x ?? 0, a?.y ?? 0);
    const bMagnitude = b?.magnitude ??
        Math.hypot(b?.x ?? 0, b?.y ?? 0);
    let angleDeg = 0;
    if (aMagnitude > 1e-8 &&
        bMagnitude > 1e-8) {
        angleDeg =
            angleDiff(Math.atan2(a.y, a.x), Math.atan2(b.y, b.x)) *
                180 /
                Math.PI;
    }
    return {
        angleDeg,
        distance: Math.abs(aMagnitude -
            bMagnitude)
    };
}
function poseDifference(a, b) {
    const angle = angleDiff(a.pose.angle, b.pose.angle);
    const distance = Math.abs(a.pose.distance -
        b.pose.distance);
    return (angle +
        distance);
}
function cloneVector(vector) {
    return {
        x: Number(vector?.x ?? 0),
        y: Number(vector?.y ?? 0),
        magnitude: Number(vector?.magnitude ??
            Math.hypot(vector?.x ?? 0, vector?.y ?? 0))
    };
}
function angleDiff(a, b) {
    let difference = Math.abs(a - b) %
        (Math.PI * 2);
    if (difference >
        Math.PI) {
        difference =
            Math.PI * 2 -
                difference;
    }
    return difference;
}
function opennessDifference(record, desired) {
    return Math.abs(record.openness -
        desired);
}
function normalizeRotationDeg(value, fallback = 0) {
    const angle = Number(value);
    if (!Number.isFinite(angle))
        return fallback;
    return ((angle % 360) + 360) % 360;
}
function normalizePoint(point) {
    if (!point) {
        return null;
    }
    if (Number.isFinite(point.x) &&
        Number.isFinite(point.y)) {
        return {
            x: Number(point.x),
            y: Number(point.y)
        };
    }
    if (point.position &&
        Number.isFinite(point.position.x) &&
        Number.isFinite(point.position.y)) {
        return {
            x: Number(point.position.x),
            y: Number(point.position.y)
        };
    }
    return null;
}
function normalizePoi(poi) {
    if (!Array.isArray(poi)) {
        return [];
    }
    return poi
        .map(normalizePoint)
        .filter(Boolean);
}
function normalizeBehavior(state, fallback = "tracking") {
    if (state ===
        "tracking" ||
        state ===
            "dazing" ||
        state ===
            "distracted") {
        return state;
    }
    return fallback;
}
function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}
function clamp01(value) {
    return clamp(value, 0, 1);
}
function randomRange(rng, min, max) {
    return (min +
        (max -
            min) *
            rng());
}
function deg(rad) {
    return (rad *
        Math.PI /
        180);
}
function performanceNow() {
    return typeof performance !==
        "undefined"
        ? performance.now()
        : Date.now();
}
function normalizeBlinkingConfig(base = {}, override = {}) {
    if (!base || typeof base !== "object" || Array.isArray(base) || !override || typeof override !== "object" || Array.isArray(override)) {
        throw new TypeError("Blinking options must be objects.");
    }

    const read = (key, fallback, minimum) => Math.max(
        minimum,
        finiteNumber(override[key] ?? base[key], fallback, `blinking ${key}`)
    );

    const minDelayMs = read("minDelayMs", 2200, 0);
    const maxDelayMs = Math.max(minDelayMs, read("maxDelayMs", 5200, 0));

    return {
        enabled: Boolean(override.enabled ?? base.enabled ?? true),
        minDelayMs,
        maxDelayMs,
        closeMs: read("closeMs", 70, 1),
        closedMs: read("closedMs", 20, 0),
        openMs: read("openMs", 100, 1),
        samplesScale: Math.min(4, read("samplesScale", 1, 0.1)),
        speed: read("speed", 1, 0.01)
    };
}
function buildBlinkFrames(eye, blinkGaze, opennessSamples, initialRecord = eye.visibleRecord) {
    const result = [];
    const used = new Set();
    let previous = initialRecord;
    for (const openness of opennessSamples) {
        const record = selectDistinctBlinkFrame(eye, blinkGaze, openness, previous, used);
        if (record) {
            result.push(record);
            used.add(record.id);
            previous =
                record;
        }
    }
    if (!result.length && initialRecord) {
        result.push(initialRecord);
    }
    return result;
}
function selectDistinctBlinkFrame(eye, desiredVector, desiredOpenness, previous, used) {
    const desiredMagnitude = Number(desiredVector?.magnitude ??
        Math.hypot(desiredVector?.x ??
            0, desiredVector?.y ??
            0));
    const desiredAngle = Math.atan2(desiredVector?.y ??
        0, desiredVector?.x ??
        0);
    const dataset = eye.constructor.dataset;
    const candidates = dataset
        .filter(record => {
        if (desiredOpenness <=
            0.05) {
            return (record.openness <=
                0.2);
        }
        return true;
    })
        .sort((a, b) => {
        const opennessA = Math.abs(a.openness -
            desiredOpenness);
        const opennessB = Math.abs(b.openness -
            desiredOpenness);
        if (Math.abs(opennessA -
            opennessB) > 1e-6) {
            return (opennessA -
                opennessB);
        }
        const angleA = angleDiff(a.pose.angle, desiredAngle);
        const angleB = angleDiff(b.pose.angle, desiredAngle);
        if (Math.abs(angleA -
            angleB) > 1e-6) {
            return (angleA -
                angleB);
        }
        const distanceA = Math.abs(a.pose.distance -
            desiredMagnitude);
        const distanceB = Math.abs(b.pose.distance -
            desiredMagnitude);
        if (Math.abs(distanceA -
            distanceB) > 1e-6) {
            return (distanceA -
                distanceB);
        }
        return (poseDifference(a, previous) -
            poseDifference(b, previous));
    });
    for (const candidate of candidates) {
        if (!used.has(candidate.id)) {
            return candidate;
        }
    }
    return (candidates[0] ??
        eye.currentRecord);
}
function buildBlinkTimeline(mode, sampleCount, config) {
    const closeMs = Math.max(1, Number(config.closeMs));
    const closedMs = Math.max(0, Number(config.closedMs));
    const openMs = Math.max(1, Number(config.openMs));
    const totalMs = closeMs +
        closedMs +
        openMs;
    const totalSamples = Math.max(3, Math.round(sampleCount));
    if (mode === "close") {
        const result = [];
        for (let i = 0; i < totalSamples; i++) {
            const t = totalSamples === 1
                ? 1
                : i /
                    (totalSamples -
                        1);
            result.push(clamp01(1 -
                easeInCubic(t)));
        }
        return {
            samples: result,
            durationMs: closeMs
        };
    }
    if (mode === "open") {
        const result = [];
        for (let i = 0; i < totalSamples; i++) {
            const t = totalSamples === 1
                ? 1
                : i /
                    (totalSamples -
                        1);
            result.push(clamp01(easeOutCubic(t)));
        }
        return {
            samples: result,
            durationMs: openMs
        };
    }
    const closeSamples = Math.max(2, Math.round(totalSamples *
        (closeMs /
            totalMs)));
    const closedSamples = closedMs <= 0
        ? 0
        : Math.max(1, Math.round(totalSamples *
            (closedMs /
                totalMs)));
    const openSamples = Math.max(2, totalSamples -
        closeSamples -
        closedSamples +
        2);
    const result = [];
    for (let i = 0; i < closeSamples; i++) {
        const t = closeSamples === 1
            ? 1
            : i /
                (closeSamples -
                    1);
        if (result.length &&
            i === 0) {
            continue;
        }
        result.push(clamp01(1 -
            easeInCubic(t)));
    }
    for (let i = 0; i < closedSamples; i++) {
        result.push(0);
    }
    for (let i = 1; i < openSamples; i++) {
        const t = openSamples === 1
            ? 1
            : i /
                (openSamples -
                    1);
        result.push(clamp01(easeOutCubic(t)));
    }
    return {
        samples: result,
        durationMs: totalMs
    };
}
function trimBlinkTimeline(timeline, currentOpenness) {
    if (!timeline ||
        !Array.isArray(timeline.samples) ||
        timeline.samples.length < 2) {
        return {
            samples: [
                clamp01(currentOpenness),
                clamp01(currentOpenness)
            ],
            durationMs: 1
        };
    }
    const openness = clamp01(currentOpenness);
    if (openness <= 0.001) {
        return {
            samples: [
                0
            ],
            durationMs: timeline.durationMs *
                0.05
        };
    }
    if (openness >= 0.999) {
        return {
            samples: timeline.samples.slice(),
            durationMs: timeline.durationMs
        };
    }
    const samples = timeline.samples;
    let startIndex = 0;
    for (let i = 0; i < samples.length; i++) {
        if (samples[i] <=
            openness) {
            startIndex =
                i;
            break;
        }
    }
    let endIndex = samples.length - 1;
    for (let i = samples.length - 1; i >= 0; i--) {
        if (samples[i] <=
            openness) {
            endIndex =
                i;
            break;
        }
    }
    const middle = samples.slice(startIndex, endIndex + 1);
    const trimmed = [];
    trimmed.push(openness);
    for (const value of middle) {
        if (value <=
            openness) {
            trimmed.push(value);
        }
    }
    if (trimmed[trimmed.length - 1] !== openness) {
        trimmed.push(openness);
    }
    if (trimmed.length < 2) {
        return {
            samples: [
                openness,
                0,
                openness
            ],
            durationMs: timeline.durationMs *
                openness
        };
    }
    const originalSpan = Math.max(1, samples.length - 1);
    const trimmedSpan = Math.max(1, endIndex -
        startIndex);
    const durationRatio = trimmedSpan /
        originalSpan;
    return {
        samples: trimmed,
        durationMs: Math.max(1, timeline.durationMs *
            durationRatio)
    };
}
function easeInCubic(value) {
    const t = clamp01(value);
    return (t *
        t *
        t);
}
function easeOutCubic(value) {
    const t = clamp01(value);
    const inverse = 1 - t;
    return (1 -
        inverse *
            inverse *
            inverse);
}
function mulberry32(seed) {
    let a = (Number(seed) >>>
        0) ||
        1;
    return function () {
        a |= 0;
        a =
            (a +
                0x6D2B79F5) |
                0;
        let t = Math.imul(a ^
            (a >>>
                15), 1 | a);
        t =
            (t +
                Math.imul(t ^
                    (t >>>
                        7), 61 | t)) ^
                t;
        return ((t ^
            (t >>>
                14)) >>>
            0) /
            4294967296;
    };
}
