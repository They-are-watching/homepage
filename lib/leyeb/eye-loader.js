import { createEyeLibrary } from "./eye-engine.js";
import { EyeSystem } from "./eye-system.js";

const PACKAGE_URL = new URL("./", import.meta.url);
const IMAGE_URL = new URL("./img/", PACKAGE_URL);

export async function loadEyeLibrary(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
        throw new TypeError("Eye library options must be an object.");
    }

    const {
        container,
        autoStart = true,
        pauseWhenHidden = true,
        rendererOptions,
        spawnArea = null,
        spawn = null,
        ...engineOptions
    } = options;

    if (!container) {
        throw new TypeError("loadEyeLibrary() requires a container element or selector.");
    }

    const [manifest, rows, poseIndex] = await Promise.all([
        readJson(new URL("manifest.json", PACKAGE_URL), "manifest"),
        readJson(new URL("eyes.json", IMAGE_URL), "eye dataset"),
        readJson(new URL("pose-index.json", IMAGE_URL), "pose index")
    ]);

    validateManifest(manifest, rows, poseIndex);

    const dataset = prepareDataset(rows, manifest.assets);
    const sequences = manifest.lifecycleSequences ?? {};
    const spawnFrames = prepareFrames(sequences.spawn, "spawn", manifest.assets);
    const popFrames = prepareFrames(sequences["spawn/pop"], "pop", manifest.assets);

    const EyeFactory = createEyeLibrary(dataset, {
        ...engineOptions,
        poseIndex,
        spawnFrames,
        popFrames
    });

    return new EyeSystem(EyeFactory, container, {
        autoStart,
        pauseWhenHidden,
        rendererOptions,
        spawnArea,
        spawn
    });
}

async function readJson(url, label) {
    let response;

    try {
        response = await fetch(url);
    } catch (error) {
        throw new Error(`Could not fetch ${label}: ${url.href}`, { cause: error });
    }

    if (!response.ok) {
        throw new Error(`Could not load ${label}: ${response.status} ${response.statusText} (${url.href})`);
    }

    try {
        return await response.json();
    } catch (error) {
        throw new Error(`Invalid JSON in ${label}: ${url.href}`, { cause: error });
    }
}

function validateManifest(manifest, rows, poseIndex) {
    if (!manifest || manifest.version !== 1 || manifest.assetType !== "eye-library") {
        throw new Error("Invalid eye library manifest.");
    }

    if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error("The eye dataset must be a non-empty array.");
    }

    if (manifest.recordCount !== rows.length) {
        throw new Error(`Manifest record count does not match the dataset (${manifest.recordCount} expected, ${rows.length} found).`);
    }

    if (!manifest.assets || typeof manifest.assets !== "object" || Array.isArray(manifest.assets)) {
        throw new Error("The eye library manifest has no valid asset index.");
    }

    if (
        !poseIndex ||
        poseIndex.version !== 1 ||
        poseIndex.datasetSha256 !== manifest.datasetSha256
    ) {
        throw new Error("The eye pose index does not match the compiled dataset.");
    }
}

function prepareDataset(rows, assets) {
    const ids = new Set();

    return rows.map((row, index) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) {
            throw new Error(`Invalid eye dataset record at index ${index}.`);
        }

        if (typeof row.id !== "string" || !row.id.trim()) {
            throw new Error(`Eye dataset record ${index} has no valid id.`);
        }

        if (ids.has(row.id)) {
            throw new Error(`Duplicate eye dataset id: ${row.id}`);
        }

        ids.add(row.id);

        const pupil = validatePoint(row.pupil, `pupil for ${row.id}`);
        const gaze = validatePoint(row.gaze, `gaze for ${row.id}`);
        const openness = row.openness ?? 1;

        if (!Number.isFinite(openness) || openness < 0 || openness > 1) {
            throw new Error(`Invalid openness value for ${row.id}.`);
        }

        const metadata = assets[row.src];

        if (!metadata || !Number.isFinite(metadata.width) || !Number.isFinite(metadata.height) ||
            metadata.width <= 0 || metadata.height <= 0) {
            throw new Error(`Missing or invalid image metadata for ${row.id}: ${row.src}`);
        }

        return {
            ...row,
            pupil,
            gaze,
            openness,
            aspectRatio: metadata.width / metadata.height,
            src: resolveAssetUrl(row.src, IMAGE_URL)
        };
    });
}

function validatePoint(point, label) {
    if (
        !Array.isArray(point) ||
        point.length !== 2 ||
        !point.every(value => Number.isFinite(value) && value >= 0 && value <= 1)
    ) {
        throw new Error(`Invalid ${label}; expected two normalized coordinates.`);
    }

    return point;
}

function prepareFrames(paths, label, assets) {
    if (paths === undefined) return [];

    if (!Array.isArray(paths)) {
        throw new Error(`Invalid ${label} animation sequence in manifest.`);
    }

    return paths.map((path, index) => {
        const metadata = assets[path];

        if (!metadata || !Number.isFinite(metadata.width) || !Number.isFinite(metadata.height) ||
            metadata.width <= 0 || metadata.height <= 0) {
            throw new Error(`Missing or invalid image metadata for ${label} frame: ${path}`);
        }

        return {
            id: `${label}-${index}`,
            aspectRatio: metadata.width / metadata.height,
            src: resolveAssetUrl(path, IMAGE_URL)
        };
    });
}

function resolveAssetUrl(path, baseUrl) {
    if (typeof path !== "string" || !path.trim()) {
        throw new Error("Eye asset paths must be non-empty relative paths.");
    }

    let decoded;

    try {
        decoded = decodeURIComponent(path);
    } catch {
        throw new Error(`Invalid encoded eye asset path: ${path}`);
    }

    const normalized = decoded.replaceAll("\\", "/");
    const segments = normalized.split("/");

    if (
        normalized.startsWith("/") ||
        /^[a-z][a-z\d+.-]*:/i.test(normalized) ||
        normalized.includes("?") ||
        normalized.includes("#") ||
        normalized.includes("\0") ||
        segments.some(segment => segment === ".." || segment === "." || segment === "")
    ) {
        throw new Error(`Invalid eye asset path: ${path}`);
    }

    const url = new URL(normalized, baseUrl);

    if (url.origin !== baseUrl.origin || !url.pathname.startsWith(baseUrl.pathname)) {
        throw new Error(`Eye asset path escapes the library directory: ${path}`);
    }

    return url.href;
}
