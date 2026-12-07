import { Injectable } from '@angular/core';
import * as Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { LocalStorageService } from '@shared/utils/local-storage.service';
import {
    CleanupEmbedHandoffResult,
    EMBED_HANDOFF_ALLOWED_AMBIGUITY_STRATEGIES,
    EMBED_HANDOFF_ALLOWED_DEFAULT_VIEWS,
    EMBED_HANDOFF_ALLOWED_DISTANCE_METRICS,
    EMBED_HANDOFF_ALLOWED_NETWORK_DISTANCE_SOURCES,
    EMBED_HANDOFF_ALLOWED_NODE_SHAPES,
    EMBED_HANDOFF_ALLOWED_TN93_DISTANCE_DISPLAY_FORMATS,
    EMBED_HANDOFF_ALLOWED_MAP_ADMIN_LAYER_MODES,
    EMBED_HANDOFF_ALLOWED_MAP_BACKGROUND_TYPES,
    EMBED_HANDOFF_ALLOWED_MAP_LOCATION_TYPES,
    ConsumeEmbedHandoffResult,
    EMBED_HANDOFF_ALLOWED_KINDS,
    EMBED_HANDOFF_MAX_FILE_BYTES,
    EMBED_HANDOFF_MAX_FILES,
    EMBED_HANDOFF_MAX_TOTAL_BYTES,
    EMBED_HANDOFF_QUERY_PARAM,
    EMBED_HANDOFF_STORAGE_PREFIX,
    EMBED_HANDOFF_TTL_MS,
    EMBED_HANDOFF_VERSION,
    EmbedFileKind,
    EmbedFileOptionsV1,
    EmbedFileV1,
    EmbedLaunchOptionsV1,
    EmbedMapBackgroundV1,
    EmbedMapLocationV1,
    EmbedMapSettingsV1,
    EmbedVariableColorScaleV1,
    EmbedPayloadMetadataV1,
    ImportedEmbedFile,
    StoredEmbedHandoffV1,
} from './embed-handoff.types';
import { looksLikeMapleAlignment } from '@app/helperClasses/maple-format';

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_KINDS = new Set<string>(EMBED_HANDOFF_ALLOWED_KINDS);
const NODE_FILE_NAME_HINT = /(node|metadata|attribute|sample|case)/i;
const LINK_FILE_NAME_HINT = /(link|edge|network|pair|molten)/i;
const MATRIX_FILE_NAME_HINT = /(matrix|distance|dist)/i;
const FASTA_EXTENSION_PATTERN = /^(?:fa|faa|fasta|fas|fna)$/i;
const MAPLE_EXTENSION_PATTERN = /^maple$/i;
const NEWICK_EXTENSION_PATTERN = /^(?:nwk|newick|tree|tre)$/i;
const LINK_SOURCE_HEADERS = ['source', 'src', 'from', 'sequence1', 'seq1', 'sample1'];
const LINK_TARGET_HEADERS = ['target', 'tgt', 'to', 'sequence2', 'seq2', 'sample2'];
const NODE_ID_HEADERS = ['id', 'sampleid', 'sample_id', 'nodeid', 'node_id'];
const NODE_SEQUENCE_HEADERS = ['seq', 'sequence'];
const ALLOWED_DEFAULT_VIEWS = new Set<string>(EMBED_HANDOFF_ALLOWED_DEFAULT_VIEWS);
const ALLOWED_DISTANCE_METRICS = new Set<string>(EMBED_HANDOFF_ALLOWED_DISTANCE_METRICS);
const ALLOWED_NETWORK_DISTANCE_SOURCES = new Set<string>(EMBED_HANDOFF_ALLOWED_NETWORK_DISTANCE_SOURCES);
const ALLOWED_AMBIGUITY_STRATEGIES = new Set<string>(EMBED_HANDOFF_ALLOWED_AMBIGUITY_STRATEGIES);
const ALLOWED_NODE_SHAPES = new Set<string>(EMBED_HANDOFF_ALLOWED_NODE_SHAPES);
const ALLOWED_TN93_DISTANCE_DISPLAY_FORMATS = new Set<string>(EMBED_HANDOFF_ALLOWED_TN93_DISTANCE_DISPLAY_FORMATS);
const ALLOWED_MAP_LOCATION_TYPES = new Set<string>(EMBED_HANDOFF_ALLOWED_MAP_LOCATION_TYPES);
const ALLOWED_MAP_BACKGROUND_TYPES = new Set<string>(EMBED_HANDOFF_ALLOWED_MAP_BACKGROUND_TYPES);
const ALLOWED_MAP_ADMIN_LAYER_MODES = new Set<string>(EMBED_HANDOFF_ALLOWED_MAP_ADMIN_LAYER_MODES);
const BASE_NODE_FIELDS = ['index', '_id', 'selected', 'cluster', 'visible', 'degree', 'origin'];
const BASE_LINK_FIELDS = ['index', 'source', 'target', 'distance', 'visible', 'cluster', 'origin', 'nn', 'directed'];
const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

type TabularPreview = {
    headers: string[];
    rows: Record<string, unknown>[];
};

@Injectable({
    providedIn: 'root',
})
export class EmbedHandoffService {

    constructor(private localStorageService: LocalStorageService) { }

    hasPendingHandoffInUrl(): boolean {
        return !!this.getPendingHandoffIdFromUrl();
    }

    getPendingHandoffIdFromUrl(): string | null {
        const queryParams = new URLSearchParams(window.location.search);
        const queryHandoffId = queryParams.get(EMBED_HANDOFF_QUERY_PARAM);

        if (queryHandoffId) {
            return queryHandoffId;
        }

        return this.getHandoffIdFromHash(window.location.hash);
    }

    clearHandoffQueryParams(): void {
        const url = new URL(window.location.href);
        url.searchParams.delete(EMBED_HANDOFF_QUERY_PARAM);
        url.searchParams.delete('skipDemoSession');
        const normalizedSearch = url.searchParams.toString();
        const normalizedHash = this.removeHandoffParamsFromHash(url.hash);
        const nextUrl = `${url.pathname}${normalizedSearch ? `?${normalizedSearch}` : ''}${normalizedHash}`;
        window.history.replaceState({}, document.title, nextUrl);
    }

    async cleanupExpiredHandoffs(now = Date.now()): Promise<CleanupEmbedHandoffResult> {
        const result: CleanupEmbedHandoffResult = { scanned: 0, removed: 0, errors: 0 };
        const keys = await this.localStorageService.keysAsync();
        const handoffKeys = keys.filter(key => key.startsWith(EMBED_HANDOFF_STORAGE_PREFIX));

        for (const key of handoffKeys) {
            result.scanned += 1;

            try {
                const stored = await this.localStorageService.getItemAsync<StoredEmbedHandoffV1 | string>(key);

                if (this.shouldRemoveStoredHandoff(stored, now)) {
                    await this.localStorageService.removeItemAsync(key);
                    result.removed += 1;
                }
            } catch {
                result.errors += 1;

                try {
                    await this.localStorageService.removeItemAsync(key);
                    result.removed += 1;
                } catch {
                    result.errors += 1;
                }
            }
        }

        return result;
    }

    async consumePendingHandoffFromUrl(): Promise<ConsumeEmbedHandoffResult> {
        const handoffId = this.getPendingHandoffIdFromUrl();

        if (!handoffId) {
            return { status: 'none' };
        }

        const storageKey = this.buildStorageKey(handoffId);

        try {
            const stored = await this.localStorageService.getItemAsync<StoredEmbedHandoffV1 | string>(storageKey);

            if (!stored) {
                throw new Error('The requested partner handoff was not found or has already been consumed.');
            }

            const handoff = this.validateStoredHandoff(stored, handoffId);
            const files = await this.normalizeImportedFiles(handoff.files);
            this.validateLaunchFieldSettings(handoff.launch, files);

            await this.localStorageService.removeItemAsync(storageKey);

            return {
                status: 'success',
                handoffId,
                handoff,
                files,
            };
        } catch (error) {
            await this.localStorageService.removeItemAsync(storageKey);

            return {
                status: 'error',
                handoffId,
                message: error instanceof Error ? error.message : 'Unable to load the partner handoff payload.',
            };
        }
    }

    private buildStorageKey(handoffId: string): string {
        return `${EMBED_HANDOFF_STORAGE_PREFIX}${handoffId}`;
    }

    private getHandoffIdFromHash(hash: string): string | null {
        const normalizedHash = hash.replace(/^#/, '');

        if (!normalizedHash) {
            return null;
        }

        const paramText = normalizedHash.includes('?')
            ? normalizedHash.slice(normalizedHash.indexOf('?') + 1)
            : normalizedHash;
        const hashParams = new URLSearchParams(paramText.replace(/^\?/, ''));

        return hashParams.get(EMBED_HANDOFF_QUERY_PARAM);
    }

    private removeHandoffParamsFromHash(hash: string): string {
        const normalizedHash = hash.replace(/^#/, '');

        if (!normalizedHash) {
            return '';
        }

        const routeIndex = normalizedHash.indexOf('?');
        const routePrefix = routeIndex >= 0 ? normalizedHash.slice(0, routeIndex) : '';
        const paramText = routeIndex >= 0 ? normalizedHash.slice(routeIndex + 1) : normalizedHash;
        const hashParams = new URLSearchParams(paramText.replace(/^\?/, ''));

        if (!hashParams.has(EMBED_HANDOFF_QUERY_PARAM) && !hashParams.has('skipDemoSession')) {
            return hash;
        }

        hashParams.delete(EMBED_HANDOFF_QUERY_PARAM);
        hashParams.delete('skipDemoSession');

        const nextParams = hashParams.toString();

        if (routePrefix) {
            return nextParams ? `#${routePrefix}?${nextParams}` : `#${routePrefix}`;
        }

        return nextParams ? `#${nextParams}` : '';
    }

    private shouldRemoveStoredHandoff(stored: StoredEmbedHandoffV1 | string | null, now: number): boolean {
        if (!stored) {
            return true;
        }

        try {
            const parsed = typeof stored === 'string' ? JSON.parse(stored) : stored;
            const sanitized = this.sanitizeObject(parsed, 'handoff');

            if (!this.isPlainObject(sanitized)) {
                return true;
            }

            const version = Number(sanitized.version);
            const createdAt = Number(sanitized.createdAt);
            const expiresAt = Number(sanitized.expiresAt);

            if (version !== EMBED_HANDOFF_VERSION) {
                return true;
            }

            if (!Number.isFinite(createdAt) || !Number.isFinite(expiresAt)) {
                return true;
            }

            if (expiresAt < now) {
                return true;
            }

            if (expiresAt - createdAt > EMBED_HANDOFF_TTL_MS) {
                return true;
            }

            return !Array.isArray(sanitized.files) || sanitized.files.length === 0;
        } catch {
            return true;
        }
    }

    private validateStoredHandoff(stored: StoredEmbedHandoffV1 | string, handoffId: string): StoredEmbedHandoffV1 {
        const parsed = typeof stored === 'string' ? JSON.parse(stored) : stored;
        const sanitized = this.sanitizeObject(parsed, 'handoff');

        if (!this.isPlainObject(sanitized)) {
            throw new Error('The partner handoff payload is malformed.');
        }

        if ('session' in sanitized || 'tabs' in sanitized) {
            throw new Error('Full session imports are not allowed in the partner handoff flow.');
        }

        const version = Number(sanitized.version);
        const partnerId = this.requireString(sanitized.partnerId, 'partnerId');
        const createdAt = Number(sanitized.createdAt);
        const expiresAt = Number(sanitized.expiresAt);
        const files = sanitized.files;

        if (version !== EMBED_HANDOFF_VERSION) {
            throw new Error(`Unsupported partner handoff version: ${version}.`);
        }

        if (!Number.isFinite(createdAt) || !Number.isFinite(expiresAt)) {
            throw new Error('The partner handoff is missing timestamps.');
        }

        if (expiresAt < Date.now()) {
            throw new Error('The partner handoff expired before it could be loaded.');
        }

        if (expiresAt - createdAt > EMBED_HANDOFF_TTL_MS) {
            throw new Error('The partner handoff exceeds the allowed lifetime.');
        }

        if (!Array.isArray(files) || files.length === 0) {
            throw new Error('The partner handoff did not include any files.');
        }

        if (files.length > EMBED_HANDOFF_MAX_FILES) {
            throw new Error(`The partner handoff exceeds the ${EMBED_HANDOFF_MAX_FILES} file limit.`);
        }

        return {
            version,
            partnerId,
            handoffId,
            createdAt,
            expiresAt,
            nonce: typeof sanitized.nonce === 'string' ? sanitized.nonce : undefined,
            metadata: this.normalizeMetadata(sanitized.metadata),
            launch: this.normalizeLaunchOptions(sanitized.launch),
            files: files as EmbedFileV1[],
        };
    }

    private normalizeMetadata(metadata: unknown): EmbedPayloadMetadataV1 | undefined {
        if (!metadata || !this.isPlainObject(metadata)) {
            return undefined;
        }

        const normalized: EmbedPayloadMetadataV1 = {};

        if (typeof metadata.datasetName === 'string' && metadata.datasetName.trim()) {
            normalized.datasetName = metadata.datasetName.trim();
        }

        if (typeof metadata.sourceApp === 'string' && metadata.sourceApp.trim()) {
            normalized.sourceApp = metadata.sourceApp.trim();
        }

        return Object.keys(normalized).length ? normalized : undefined;
    }

    private normalizeLaunchOptions(launch: unknown): EmbedLaunchOptionsV1 | undefined {
        if (!launch) {
            return undefined;
        }

        if (!this.isPlainObject(launch)) {
            throw new Error('The partner handoff launch options are malformed.');
        }

        const normalized: EmbedLaunchOptionsV1 = {};

        if (typeof launch.datasetName !== 'undefined') {
            if (typeof launch.datasetName !== 'string') {
                throw new Error('Launch option "datasetName" must be a string.');
            }
            if (launch.datasetName.trim()) {
                normalized.datasetName = launch.datasetName.trim();
            }
        }

        if (typeof launch.defaultView !== 'undefined') {
            const defaultView = this.requireAllowedLaunchString(launch.defaultView, ALLOWED_DEFAULT_VIEWS, 'defaultView');
            normalized.defaultView = defaultView as EmbedLaunchOptionsV1['defaultView'];
        }

        if (typeof launch.networkDistanceSource !== 'undefined') {
            const networkDistanceSource = this.requireAllowedLaunchString(
                String(launch.networkDistanceSource).toLowerCase(),
                ALLOWED_NETWORK_DISTANCE_SOURCES,
                'networkDistanceSource'
            );
            normalized.networkDistanceSource = networkDistanceSource as EmbedLaunchOptionsV1['networkDistanceSource'];
        }

        if (typeof launch.distanceMetric !== 'undefined') {
            const distanceMetric = this.requireAllowedLaunchString(
                String(launch.distanceMetric).toLowerCase(),
                ALLOWED_DISTANCE_METRICS,
                'distanceMetric'
            );
            normalized.distanceMetric = distanceMetric as EmbedLaunchOptionsV1['distanceMetric'];
        }

        if (typeof launch.linkThreshold !== 'undefined') {
            normalized.linkThreshold = this.requireNonNegativeFiniteNumber(launch.linkThreshold, 'linkThreshold');
        }

        if (typeof launch.ambiguityStrategy !== 'undefined') {
            const ambiguityStrategy = this.requireAllowedLaunchString(
                String(launch.ambiguityStrategy).toUpperCase(),
                ALLOWED_AMBIGUITY_STRATEGIES,
                'ambiguityStrategy'
            );
            normalized.ambiguityStrategy = ambiguityStrategy as EmbedLaunchOptionsV1['ambiguityStrategy'];
        }

        if (typeof launch.ambiguityThreshold !== 'undefined') {
            normalized.ambiguityThreshold = this.requireNonNegativeFiniteNumber(launch.ambiguityThreshold, 'ambiguityThreshold');
        }

        if (typeof launch.globalSettings !== 'undefined') {
            normalized.globalSettings = this.normalizeLaunchGlobalSettings(launch.globalSettings);
        }

        if (typeof launch.mapSettings !== 'undefined') {
            normalized.mapSettings = this.normalizeLaunchMapSettings(launch.mapSettings);
        }

        return Object.keys(normalized).length ? normalized : undefined;
    }

    private normalizeLaunchMapSettings(mapSettings: unknown): EmbedMapSettingsV1 {
        if (!this.isPlainObject(mapSettings)) {
            throw new Error('Launch option "mapSettings" must be an object.');
        }

        this.assertAllowedLaunchKeys(mapSettings, ['location', 'background', 'network', 'nodes', 'links'], 'mapSettings');
        const normalized: EmbedMapSettingsV1 = {};

        if (typeof mapSettings.location !== 'undefined') {
            normalized.location = this.normalizeMapLocation(mapSettings.location);
        }
        if (typeof mapSettings.background !== 'undefined') {
            normalized.background = this.normalizeMapBackground(mapSettings.background);
        }
        if (typeof mapSettings.network !== 'undefined') {
            if (!this.isPlainObject(mapSettings.network)) {
                throw new Error('Launch option "mapSettings.network" must be an object.');
            }
            this.assertAllowedLaunchKeys(mapSettings.network, ['showNodes', 'showLinks'], 'mapSettings.network');
            normalized.network = {};
            (['showNodes', 'showLinks'] as const).forEach(fieldName => {
                if (typeof mapSettings.network[fieldName] !== 'undefined') {
                    normalized.network[fieldName] = this.requireLaunchBoolean(
                        mapSettings.network[fieldName],
                        `mapSettings.network.${fieldName}`
                    );
                }
            });
        }
        if (typeof mapSettings.nodes !== 'undefined') {
            if (!this.isPlainObject(mapSettings.nodes)) {
                throw new Error('Launch option "mapSettings.nodes" must be an object.');
            }
            this.assertAllowedLaunchKeys(
                mapSettings.nodes,
                ['collapse', 'autoExpandSelected', 'transparency', 'jitter', 'tooltipField', 'size'],
                'mapSettings.nodes'
            );
            normalized.nodes = {};
            (['collapse', 'autoExpandSelected'] as const).forEach(fieldName => {
                if (typeof mapSettings.nodes[fieldName] !== 'undefined') {
                    normalized.nodes[fieldName] = this.requireLaunchBoolean(
                        mapSettings.nodes[fieldName],
                        `mapSettings.nodes.${fieldName}`
                    );
                }
            });
            if (typeof mapSettings.nodes.transparency !== 'undefined') {
                normalized.nodes.transparency = this.requireFiniteNumberInRange(
                    mapSettings.nodes.transparency,
                    'mapSettings.nodes.transparency',
                    0,
                    1
                );
            }
            if (typeof mapSettings.nodes.jitter !== 'undefined') {
                normalized.nodes.jitter = this.requireFiniteNumberInRange(
                    mapSettings.nodes.jitter,
                    'mapSettings.nodes.jitter',
                    -2,
                    2
                );
            }
            if (typeof mapSettings.nodes.tooltipField !== 'undefined') {
                normalized.nodes.tooltipField = this.requireNonEmptyLaunchString(
                    mapSettings.nodes.tooltipField,
                    'mapSettings.nodes.tooltipField'
                );
            }
            if (typeof mapSettings.nodes.size !== 'undefined') {
                const size = this.requireFiniteNumberInRange(mapSettings.nodes.size, 'mapSettings.nodes.size', 16, 80);
                if (!Number.isInteger(size) || size % 2 !== 0) {
                    throw new Error('Launch option "mapSettings.nodes.size" must be an even integer from 16 through 80.');
                }
                normalized.nodes.size = size;
            }
        }
        if (typeof mapSettings.links !== 'undefined') {
            if (!this.isPlainObject(mapSettings.links)) {
                throw new Error('Launch option "mapSettings.links" must be an object.');
            }
            this.assertAllowedLaunchKeys(mapSettings.links, ['transparency', 'tooltipField'], 'mapSettings.links');
            normalized.links = {};
            if (typeof mapSettings.links.transparency !== 'undefined') {
                normalized.links.transparency = this.requireFiniteNumberInRange(
                    mapSettings.links.transparency,
                    'mapSettings.links.transparency',
                    0,
                    1
                );
            }
            if (typeof mapSettings.links.tooltipField !== 'undefined') {
                normalized.links.tooltipField = this.requireNonEmptyLaunchString(
                    mapSettings.links.tooltipField,
                    'mapSettings.links.tooltipField'
                );
            }
        }

        return normalized;
    }

    private normalizeMapLocation(value: unknown): EmbedMapLocationV1 {
        if (!this.isPlainObject(value)) {
            throw new Error('Launch option "mapSettings.location" must be an object.');
        }

        const type = this.requireAllowedLaunchString(value.type, ALLOWED_MAP_LOCATION_TYPES, 'mapSettings.location.type');
        switch (type) {
            case 'none':
                this.assertAllowedLaunchKeys(value, ['type'], 'mapSettings.location');
                return { type };
            case 'coordinates':
                this.assertAllowedLaunchKeys(value, ['type', 'latitudeField', 'longitudeField'], 'mapSettings.location');
                return {
                    type,
                    latitudeField: this.requireNonEmptyLaunchString(value.latitudeField, 'mapSettings.location.latitudeField'),
                    longitudeField: this.requireNonEmptyLaunchString(value.longitudeField, 'mapSettings.location.longitudeField'),
                };
            case 'census-tract':
            case 'postal-code':
            case 'state':
            case 'country':
                this.assertAllowedLaunchKeys(value, ['type', 'field'], 'mapSettings.location');
                return { type, field: this.requireNonEmptyLaunchString(value.field, 'mapSettings.location.field') };
            case 'county':
                this.assertAllowedLaunchKeys(value, ['type', 'countyField', 'stateField'], 'mapSettings.location');
                return {
                    type,
                    countyField: this.requireNonEmptyLaunchString(value.countyField, 'mapSettings.location.countyField'),
                    stateField: this.requireNonEmptyLaunchString(value.stateField, 'mapSettings.location.stateField'),
                };
            default:
                throw new Error('Launch option "mapSettings.location.type" used an unsupported value.');
        }
    }

    private normalizeMapBackground(value: unknown): EmbedMapBackgroundV1 {
        if (!this.isPlainObject(value)) {
            throw new Error('Launch option "mapSettings.background" must be an object.');
        }

        const type = this.requireAllowedLaunchString(value.type, ALLOWED_MAP_BACKGROUND_TYPES, 'mapSettings.background.type');
        if (type !== 'offline') {
            this.assertAllowedLaunchKeys(value, ['type'], 'mapSettings.background');
            return { type: type as 'vector' | 'satellite' | 'none' };
        }

        this.assertAllowedLaunchKeys(value, ['type', 'countries', 'states', 'counties'], 'mapSettings.background');
        const normalized: Extract<EmbedMapBackgroundV1, { type: 'offline' }> = { type };
        (['countries', 'states', 'counties'] as const).forEach(fieldName => {
            if (typeof value[fieldName] !== 'undefined') {
                normalized[fieldName] = this.requireAllowedLaunchString(
                    value[fieldName],
                    ALLOWED_MAP_ADMIN_LAYER_MODES,
                    `mapSettings.background.${fieldName}`
                ) as Extract<EmbedMapBackgroundV1, { type: 'offline' }>[typeof fieldName];
            }
        });
        return normalized;
    }

    private normalizeLaunchGlobalSettings(globalSettings: unknown): NonNullable<EmbedLaunchOptionsV1['globalSettings']> {
        if (!this.isPlainObject(globalSettings)) {
            throw new Error('Launch option "globalSettings" must be an object.');
        }

        const normalized: NonNullable<EmbedLaunchOptionsV1['globalSettings']> = {};

        ['nodeColorBy', 'linkColorBy', 'nodeShapeBy'].forEach(fieldName => {
            const value = globalSettings[fieldName];
            if (typeof value === 'undefined') {
                return;
            }
            if (typeof value !== 'string') {
                throw new Error(`Launch global setting "${fieldName}" must be a string.`);
            }
            if (value.trim()) {
                normalized[fieldName] = value.trim();
            }
        });

        ['nodeColor', 'linkColor', 'selectedColor', 'backgroundColor'].forEach(fieldName => {
            const value = globalSettings[fieldName];
            if (typeof value === 'undefined') {
                return;
            }
            if (typeof value !== 'string' || !HEX_COLOR_PATTERN.test(value.trim())) {
                throw new Error(`Launch global setting "${fieldName}" must be a 6-digit hex color.`);
            }
            normalized[fieldName] = value.trim();
        });

        (['nodeColorScale', 'linkColorScale'] as const).forEach(fieldName => {
            const value = globalSettings[fieldName];
            if (typeof value !== 'undefined') {
                normalized[fieldName] = this.normalizeVariableColorScale(value, `globalSettings.${fieldName}`);
            }
        });

        if (typeof globalSettings.nodeShape !== 'undefined') {
            const nodeShape = this.requireAllowedLaunchString(
                globalSettings.nodeShape,
                ALLOWED_NODE_SHAPES,
                'globalSettings.nodeShape'
            );
            normalized.nodeShape = nodeShape as NonNullable<EmbedLaunchOptionsV1['globalSettings']>['nodeShape'];
        }

        if (typeof globalSettings.clusterMinimumSize !== 'undefined') {
            normalized.clusterMinimumSize = this.requireNonNegativeFiniteNumber(globalSettings.clusterMinimumSize, 'clusterMinimumSize');
        }

        if (typeof globalSettings.tn93DistanceDisplayFormat !== 'undefined') {
            const displayFormat = this.requireAllowedLaunchString(
                String(globalSettings.tn93DistanceDisplayFormat).toLowerCase(),
                ALLOWED_TN93_DISTANCE_DISPLAY_FORMATS,
                'globalSettings.tn93DistanceDisplayFormat'
            );
            normalized.tn93DistanceDisplayFormat = displayFormat as NonNullable<EmbedLaunchOptionsV1['globalSettings']>['tn93DistanceDisplayFormat'];
        }

        return normalized;
    }

    private normalizeVariableColorScale(value: unknown, fieldName: string): EmbedVariableColorScaleV1 {
        if (!this.isPlainObject(value)) {
            throw new Error(`Launch option "${fieldName}" must be an object.`);
        }

        const allowedModes = new Set(['auto', 'categorical', 'continuous']);
        if (typeof value.mode !== 'string' || !allowedModes.has(value.mode)) {
            throw new Error(`Launch option "${fieldName}.mode" used an unsupported value.`);
        }

        const normalized: EmbedVariableColorScaleV1 = {
            mode: value.mode as EmbedVariableColorScaleV1['mode'],
        };

        if (typeof value.domain !== 'undefined') {
            if (!this.isPlainObject(value.domain)) {
                throw new Error(`Launch option "${fieldName}.domain" must contain finite min and max values.`);
            }
            const min = Number(value.domain.min);
            const max = Number(value.domain.max);
            if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
                throw new Error(`Launch option "${fieldName}.domain" must have finite min less than max.`);
            }
            normalized.domain = { min, max };
        }

        if (typeof value.stops !== 'undefined') {
            if (!normalized.domain) {
                throw new Error(`Launch option "${fieldName}.stops" requires a custom domain.`);
            }
            if (!Array.isArray(value.stops) || value.stops.length < 2) {
                throw new Error(`Launch option "${fieldName}.stops" must contain at least two stops.`);
            }

            normalized.stops = value.stops.map((stop, index) => {
                if (!this.isPlainObject(stop)) {
                    throw new Error(`Launch option "${fieldName}.stops[${index}]" must be an object.`);
                }
                const stopValue = Number(stop.value);
                if (!Number.isFinite(stopValue) || typeof stop.color !== 'string' || !HEX_COLOR_PATTERN.test(stop.color.trim())) {
                    throw new Error(`Launch option "${fieldName}.stops[${index}]" must have a finite value and 6-digit hex color.`);
                }
                return { value: stopValue, color: stop.color.trim() };
            });

            const domain = normalized.domain;
            const stops = normalized.stops;
            const strictlyIncreasing = stops.every((stop, index) => index === 0 || stop.value > stops[index - 1].value);
            if (!strictlyIncreasing || stops[0].value !== domain.min || stops[stops.length - 1].value !== domain.max) {
                throw new Error(`Launch option "${fieldName}.stops" must increase strictly and span the custom domain.`);
            }
        }

        if (typeof value.missingColor !== 'undefined') {
            if (typeof value.missingColor !== 'string' || !HEX_COLOR_PATTERN.test(value.missingColor.trim())) {
                throw new Error(`Launch option "${fieldName}.missingColor" must be a 6-digit hex color.`);
            }
            normalized.missingColor = value.missingColor.trim();
        }

        if (normalized.mode === 'categorical' && (normalized.domain || normalized.stops)) {
            throw new Error(`Launch option "${fieldName}" cannot use a domain or stops in categorical mode.`);
        }

        return normalized;
    }

    private requireAllowedLaunchString(value: unknown, allowedValues: Set<string>, fieldName: string): string {
        if (typeof value !== 'string' || !allowedValues.has(value.trim())) {
            throw new Error(`Launch option "${fieldName}" used an unsupported value.`);
        }

        return value.trim();
    }

    private requireNonNegativeFiniteNumber(value: unknown, fieldName: string): number {
        const numericValue = Number(value);

        if (!Number.isFinite(numericValue) || numericValue < 0) {
            throw new Error(`Launch option "${fieldName}" must be a non-negative finite number.`);
        }

        return numericValue;
    }

    private requireFiniteNumberInRange(value: unknown, fieldName: string, minimum: number, maximum: number): number {
        const numericValue = Number(value);

        if (!Number.isFinite(numericValue) || numericValue < minimum || numericValue > maximum) {
            throw new Error(`Launch option "${fieldName}" must be a finite number from ${minimum} through ${maximum}.`);
        }

        return numericValue;
    }

    private requireLaunchBoolean(value: unknown, fieldName: string): boolean {
        if (typeof value !== 'boolean') {
            throw new Error(`Launch option "${fieldName}" must be a boolean.`);
        }
        return value;
    }

    private requireNonEmptyLaunchString(value: unknown, fieldName: string): string {
        if (typeof value !== 'string' || !value.trim()) {
            throw new Error(`Launch option "${fieldName}" must be a non-empty string.`);
        }
        return value.trim();
    }

    private assertAllowedLaunchKeys(value: Record<string, unknown>, allowedKeys: string[], fieldName: string): void {
        const allowed = new Set(allowedKeys);
        const unknownKey = Object.keys(value).find(key => !allowed.has(key));
        if (unknownKey) {
            throw new Error(`Launch option "${fieldName}.${unknownKey}" is not supported.`);
        }
    }

    private validateLaunchFieldSettings(launch: EmbedLaunchOptionsV1 | undefined, files: ImportedEmbedFile[]): void {
        const globalSettings = launch?.globalSettings;
        const mapSettings = launch?.mapSettings;

        if (!globalSettings && !mapSettings) {
            return;
        }

        const nodeFields = this.collectAvailableFields(files, 'node', BASE_NODE_FIELDS);
        const linkFields = this.collectAvailableFields(files, 'link', BASE_LINK_FIELDS);

        if (globalSettings) {
            this.requireAvailableLaunchField(globalSettings.nodeColorBy, nodeFields, 'nodeColorBy', 'Launch global setting');
            this.requireAvailableLaunchField(globalSettings.nodeShapeBy, nodeFields, 'nodeShapeBy', 'Launch global setting');
            this.requireAvailableLaunchField(globalSettings.linkColorBy, linkFields, 'linkColorBy', 'Launch global setting');

            if (globalSettings.nodeColorScale && (!globalSettings.nodeColorBy || globalSettings.nodeColorBy === 'None')) {
                throw new Error('Launch global setting "nodeColorScale" requires "nodeColorBy".');
            }
            if (globalSettings.linkColorScale && (!globalSettings.linkColorBy || globalSettings.linkColorBy === 'None')) {
                throw new Error('Launch global setting "linkColorScale" requires "linkColorBy".');
            }
        }

        const location = mapSettings?.location;
        if (location) {
            switch (location.type) {
                case 'coordinates':
                    this.requireAvailableLaunchField(location.latitudeField, nodeFields, 'location.latitudeField', 'Launch map setting');
                    this.requireAvailableLaunchField(location.longitudeField, nodeFields, 'location.longitudeField', 'Launch map setting');
                    break;
                case 'county':
                    this.requireAvailableLaunchField(location.countyField, nodeFields, 'location.countyField', 'Launch map setting');
                    this.requireAvailableLaunchField(location.stateField, nodeFields, 'location.stateField', 'Launch map setting');
                    break;
                case 'census-tract':
                case 'postal-code':
                case 'state':
                case 'country':
                    this.requireAvailableLaunchField(location.field, nodeFields, 'location.field', 'Launch map setting');
                    break;
                case 'none':
                    break;
            }
        }

        this.requireAvailableLaunchField(mapSettings?.nodes?.tooltipField, nodeFields, 'nodes.tooltipField', 'Launch map setting');
        this.requireAvailableLaunchField(mapSettings?.links?.tooltipField, linkFields, 'links.tooltipField', 'Launch map setting');
    }

    private collectAvailableFields(files: ImportedEmbedFile[], format: EmbedFileKind, defaults: string[]): Set<string> {
        const fields = new Set<string>(defaults);

        files
            .filter(file => file.format === format)
            .forEach(file => {
                (file.fields || []).forEach(field => fields.add(field));
            });

        return fields;
    }

    private requireAvailableLaunchField(
        field: string | undefined,
        availableFields: Set<string>,
        fieldName: string,
        settingType: string
    ): void {
        if (!field || field === 'None') {
            return;
        }

        if (!availableFields.has(field)) {
            throw new Error(`${settingType} "${fieldName}" requested missing field "${field}".`);
        }
    }

    private async normalizeImportedFiles(files: EmbedFileV1[]): Promise<ImportedEmbedFile[]> {
        const normalizedFiles = await Promise.all(files.map((file, index) => this.normalizeImportedFile(file, index)));
        const totalSize = normalizedFiles.reduce((sum, file) => sum + this.measureBytes(file.contents), 0);

        if (totalSize > EMBED_HANDOFF_MAX_TOTAL_BYTES) {
            throw new Error(`The partner handoff exceeds the ${this.formatBytes(EMBED_HANDOFF_MAX_TOTAL_BYTES)} total payload limit.`);
        }

        return normalizedFiles;
    }

    private async normalizeImportedFile(file: unknown, index: number): Promise<ImportedEmbedFile> {
        const sanitized = this.sanitizeObject(file, `files[${index}]`);

        if (!this.isPlainObject(sanitized)) {
            throw new Error(`File ${index + 1} is malformed.`);
        }

        const extension = this.determineExtension(sanitized);
        const kind = await this.inferKind(sanitized, extension, index);
        const contents = this.normalizeContents(kind, extension, sanitized.contents);
        const bytes = this.measureBytes(contents);

        if (bytes > EMBED_HANDOFF_MAX_FILE_BYTES) {
            throw new Error(`File ${index + 1} exceeds the ${this.formatBytes(EMBED_HANDOFF_MAX_FILE_BYTES)} file size limit.`);
        }

        const fieldMapping = await this.inferFieldMapping(kind, extension, contents, sanitized.options as EmbedFileOptionsV1 | undefined);

        return {
            name: this.normalizeFileName(this.requireString(sanitized.name, `files[${index}].name`), kind, extension),
            extension,
            format: kind,
            type: this.determineMimeType(kind, extension, sanitized.mimeType),
            contents,
            ...fieldMapping,
        };
    }

    private determineExtension(file: Record<string, unknown>): string {
        const options = this.isPlainObject(file.options) ? file.options as EmbedFileOptionsV1 : undefined;
        const explicitExtension = typeof options?.extension === 'string' ? this.normalizeExtension(options.extension) : '';

        if (explicitExtension) {
            return explicitExtension;
        }

        const fileName = typeof file.name === 'string' ? file.name.trim() : '';
        const fromName = fileName.includes('.') ? this.normalizeExtension(fileName.split('.').pop() ?? '') : '';

        if (fromName) {
            return fromName;
        }

        if (typeof file.mimeType === 'string') {
            const mimeType = file.mimeType.toLowerCase();
            if (mimeType.includes('sheet') || mimeType.includes('excel')) {
                return 'xlsx';
            }
            if (mimeType.includes('json')) {
                return 'json';
            }
        }

        if (file.contents instanceof ArrayBuffer) {
            return 'xlsx';
        }

        if (typeof file.contents === 'string') {
            const trimmed = file.contents.trim();

            if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
                return 'json';
            }

            if (looksLikeMapleAlignment(trimmed)) {
                return 'maple';
            }

            if (trimmed.startsWith('>')) {
                return 'fasta';
            }

            if (this.looksLikeNewickText(trimmed)) {
                return 'nwk';
            }
        }

        return 'csv';
    }

    private normalizeExtension(extension: string): string {
        return extension.replace(/^\.+/, '').trim().toLowerCase();
    }

    private normalizeFileName(name: string, kind: EmbedFileKind, extension: string): string {
        const trimmed = name.trim() || `${kind}.${extension}`;
        const withoutControls = trimmed.replace(/[\u0000-\u001f\u007f]/g, '');
        const safeBase = withoutControls.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
        const fallback = `${kind}.${extension}`;
        const normalized = safeBase || fallback;
        const hasExtension = normalized.toLowerCase().endsWith(`.${extension}`);

        return hasExtension ? normalized : `${normalized}.${extension}`;
    }

    private determineMimeType(kind: EmbedFileKind, extension: string, mimeType: unknown): string {
        if (typeof mimeType === 'string' && mimeType.trim()) {
            return mimeType.trim();
        }

        if (extension === 'json') {
            return 'application/json';
        }

        if (extension === 'xlsx') {
            return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        }

        if (extension === 'xls') {
            return 'application/vnd.ms-excel';
        }

        if (extension === 'tsv') {
            return 'text/tab-separated-values';
        }

        switch (kind) {
            case 'fasta':
                return 'text/x-fasta';
            case 'maple':
                return 'text/x-maple';
            case 'newick':
                return 'text/plain';
            default:
                return 'text/csv';
        }
    }

    private normalizeContents(kind: EmbedFileKind, extension: string, contents: unknown): string | ArrayBuffer | Record<string, unknown> {
        if (kind === 'auspice') {
            const parsed = typeof contents === 'string' ? JSON.parse(contents) : contents;
            const sanitized = this.sanitizeObject(parsed, 'auspice');

            if (!this.isPlainObject(sanitized) || !sanitized.meta || !sanitized.tree) {
                throw new Error('Auspice payloads must include both "meta" and "tree".');
            }

            return sanitized;
        }

        if (contents instanceof ArrayBuffer) {
            if (!this.isExcelExtension(extension)) {
                throw new Error(`Binary contents are only allowed for Excel-backed imports, not ".${extension}" files.`);
            }

            return contents;
        }

        if (typeof contents !== 'string') {
            throw new Error('Only text, Excel binaries, and Auspice objects are allowed in the partner handoff flow.');
        }

        const trimmed = contents.trim();

        if (!trimmed) {
            throw new Error('Partner handoff files may not be empty.');
        }

        if (this.containsBlockedMarkup(trimmed)) {
            throw new Error('HTML, SVG, and script-like payloads are not allowed in the partner handoff flow.');
        }

        return contents;
    }

    private async inferFieldMapping(
        kind: EmbedFileKind,
        extension: string,
        contents: string | ArrayBuffer | Record<string, unknown>,
        options?: EmbedFileOptionsV1
    ): Promise<Partial<ImportedEmbedFile>> {
        if (kind !== 'node' && kind !== 'link') {
            return {};
        }

        const headers = await this.extractHeaders(contents, extension);
        const field1 = this.resolveFieldSelection(headers, options?.field1, this.defaultFieldSelection(kind, headers, 0));
        const field2 = this.resolveFieldSelection(headers, options?.field2, this.defaultFieldSelection(kind, headers, 1));
        const field3 = kind === 'node'
            ? undefined
            : this.resolveFieldSelection(headers, options?.field3, this.defaultFieldSelection(kind, headers, 2));

        return {
            fields: headers,
            field1,
            field2,
            field3,
        };
    }

    private async extractHeaders(contents: string | ArrayBuffer | Record<string, unknown>, extension: string): Promise<string[]> {
        if (contents instanceof ArrayBuffer) {
            if (!this.isExcelExtension(extension)) {
                throw new Error(`Unable to infer headers from binary ".${extension}" contents.`);
            }

            const workbook = XLSX.read(contents, { type: 'array' });
            const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[workbook.SheetNames[0]], { defval: '' });

            if (!rows.length) {
                throw new Error('The imported spreadsheet did not contain any rows.');
            }

            return Object.keys(rows[0]).map(header => header.trim()).filter(Boolean);
        }

        if (typeof contents !== 'string') {
            throw new Error('Only string-backed node and link files can be inspected for headers.');
        }

        if (extension === 'json') {
            const parsed = JSON.parse(contents);
            const rows = Array.isArray(parsed) ? parsed : [parsed];

            if (!rows.length || !this.isPlainObject(rows[0])) {
                throw new Error('JSON-backed node and link handoffs must contain at least one object row.');
            }

            return Object.keys(rows[0]).map(header => header.trim()).filter(Boolean);
        }

        const parsed = Papa.parse<Record<string, unknown>>(contents, {
            header: true,
            preview: 1,
            skipEmptyLines: true,
        });

        const headers = (parsed.meta.fields || []).map(header => (header || '').trim()).filter(Boolean);

        if (!headers.length) {
            throw new Error('CSV-backed node and link handoffs must contain a header row.');
        }

        return headers;
    }

    private resolveFieldSelection(headers: string[], explicit: string | undefined, fallback: string): string {
        const requested = explicit?.trim();

        if (requested) {
            if (requested === 'None') {
                return requested;
            }

            if (!headers.includes(requested)) {
                throw new Error(`Requested field "${requested}" was not present in the imported dataset.`);
            }

            return requested;
        }

        return fallback;
    }

    private async inferKind(file: Record<string, unknown>, extension: string, index: number): Promise<EmbedFileKind> {
        const explicitKind = typeof file.kind === 'string' ? file.kind.trim().toLowerCase() : '';

        if (explicitKind && explicitKind !== 'auto') {
            return this.requireAllowedKind(explicitKind, index);
        }

        const inferredKind = await this.detectKind(file, extension);

        if (!inferredKind) {
            throw new Error(`File ${index + 1} did not declare a kind and MicrobeTrace could not infer one.`);
        }

        return inferredKind;
    }

    private async detectKind(file: Record<string, unknown>, extension: string): Promise<EmbedFileKind | null> {
        const name = typeof file.name === 'string' ? file.name.trim() : '';
        const contents = file.contents;

        if (this.looksLikeAuspicePayload(contents)) {
            return 'auspice';
        }

        if (MAPLE_EXTENSION_PATTERN.test(extension) || looksLikeMapleAlignment(contents) || /maple/i.test(name)) {
            return 'maple';
        }

        if (FASTA_EXTENSION_PATTERN.test(extension) || this.looksLikeFastaText(contents) || /fasta/i.test(name)) {
            return 'fasta';
        }

        if (NEWICK_EXTENSION_PATTERN.test(extension) || this.looksLikeNewickText(contents) || /newick|phylo|tree/i.test(name)) {
            return 'newick';
        }

        const preview = await this.inspectTabularFile(contents, extension);

        if (!preview) {
            return null;
        }

        if (this.looksLikeMatrix(preview, name)) {
            return 'matrix';
        }

        if (this.looksLikeLink(preview.headers, name)) {
            return 'link';
        }

        if (this.looksLikeNode(preview.headers, name)) {
            return 'node';
        }

        return 'node';
    }

    private defaultFieldSelection(kind: EmbedFileKind, headers: string[], index: number): string {
        const first = headers[0] || 'None';
        const second = headers[1] || 'None';

        if (kind === 'node') {
            if (index === 0) {
                return this.firstHeaderMatch(headers, ['ID', 'Id', 'id']) || first;
            }

            if (index === 1) {
                return this.firstHeaderMatch(headers, ['SEQUENCE', 'SEQ', 'Sequence', 'sequence', 'seq']) || 'None';
            }

            return 'None';
        }

        if (index === 0) {
            return this.firstHeaderMatch(headers, LINK_SOURCE_HEADERS) || first;
        }

        if (index === 1) {
            return this.firstHeaderMatch(headers, LINK_TARGET_HEADERS) || second;
        }

        return this.firstHeaderMatch(headers, ['length', 'distance', 'dist', 'snps', 'snpdistance', 'geneticdistance', 'tn93']) || 'None';
    }

    private firstHeaderMatch(headers: string[], preferred: string[]): string | undefined {
        const preferredSignals = new Set(preferred.map(header => this.normalizeHeaderSignal(header)));
        return headers.find(header => preferredSignals.has(this.normalizeHeaderSignal(header)));
    }

    private normalizeHeaderSignal(header: string): string {
        return String(header ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    }

    private measureBytes(contents: string | ArrayBuffer | Record<string, unknown>): number {
        if (contents instanceof ArrayBuffer) {
            return contents.byteLength;
        }

        const encoder = new TextEncoder();
        return encoder.encode(typeof contents === 'string' ? contents : JSON.stringify(contents)).length;
    }

    private formatBytes(bytes: number): string {
        return `${Math.round(bytes / (1024 * 1024))} MB`;
    }

    private containsBlockedMarkup(contents: string): boolean {
        return /^\s*<(?:!doctype|html|svg|script|body|iframe)/i.test(contents);
    }

    private isExcelExtension(extension: string): boolean {
        return extension === 'xlsx' || extension === 'xls';
    }

    private looksLikeAuspicePayload(contents: unknown): boolean {
        if (this.isPlainObject(contents)) {
            return !!contents.meta && !!contents.tree;
        }

        if (typeof contents !== 'string') {
            return false;
        }

        const trimmed = contents.trim();

        if (!trimmed.startsWith('{')) {
            return false;
        }

        try {
            const parsed = JSON.parse(trimmed);
            return this.isPlainObject(parsed) && !!parsed.meta && !!parsed.tree;
        } catch {
            return false;
        }
    }

    private looksLikeFastaText(contents: unknown): boolean {
        return typeof contents === 'string' && contents.trim().startsWith('>');
    }

    private looksLikeNewickText(contents: unknown): boolean {
        if (typeof contents !== 'string') {
            return false;
        }

        const trimmed = contents.trim();
        return trimmed.startsWith('(') && trimmed.endsWith(';');
    }

    private async inspectTabularFile(contents: unknown, extension: string): Promise<TabularPreview | null> {
        if (contents instanceof ArrayBuffer) {
            if (!this.isExcelExtension(extension)) {
                return null;
            }

            const workbook = XLSX.read(contents, { type: 'array' });
            const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[workbook.SheetNames[0]], { defval: '' });

            if (!rows.length) {
                return null;
            }

            return {
                headers: Object.keys(rows[0]).map(header => header.trim()),
                rows: rows.slice(0, 5),
            };
        }

        if (typeof contents !== 'string') {
            return null;
        }

        if (extension === 'json') {
            const parsed = JSON.parse(contents);
            const rows = Array.isArray(parsed) ? parsed : [parsed];

            if (!rows.length || !this.isPlainObject(rows[0])) {
                return null;
            }

            return {
                headers: Object.keys(rows[0]).map(header => header.trim()),
                rows: rows.slice(0, 5) as Record<string, unknown>[],
            };
        }

        const parsed = Papa.parse<Record<string, unknown>>(contents, {
            header: true,
            preview: 5,
            skipEmptyLines: true,
        });

        if (!(parsed.meta.fields || []).length) {
            return null;
        }

        return {
            headers: (parsed.meta.fields || []).map(header => (header || '').trim()),
            rows: parsed.data.slice(0, 5),
        };
    }

    private looksLikeMatrix(preview: TabularPreview, fileName: string): boolean {
        const headers = preview.headers.map(header => header.trim());
        const matrixHeaders = headers.slice(1).filter(Boolean);

        if (matrixHeaders.length < 2 || preview.rows.length < 2) {
            return false;
        }

        const firstHeader = headers[0];
        const rowLabels = preview.rows
            .map(row => String(row[firstHeader] ?? row[''] ?? '').trim())
            .filter(Boolean);
        const matchingRowLabels = rowLabels.filter(label => matrixHeaders.includes(label)).length;
        let numericCells = 0;
        let inspectedCells = 0;

        preview.rows.forEach(row => {
            matrixHeaders.slice(0, 3).forEach(header => {
                const value = row[header];
                const text = value === null || value === undefined ? '' : String(value).trim();

                if (!text) {
                    return;
                }

                inspectedCells += 1;
                if (!Number.isNaN(Number(text))) {
                    numericCells += 1;
                }
            });
        });

        if (matchingRowLabels >= Math.min(preview.rows.length, 2) && numericCells > 0 && numericCells === inspectedCells) {
            return true;
        }

        return MATRIX_FILE_NAME_HINT.test(fileName) && numericCells > 0 && numericCells === inspectedCells;
    }

    private looksLikeLink(headers: string[], fileName: string): boolean {
        const normalizedHeaders = headers.map(header => this.normalizeHeaderSignal(header)).filter(Boolean);
        const hasSource = LINK_SOURCE_HEADERS.some(header => normalizedHeaders.includes(header));
        const hasTarget = LINK_TARGET_HEADERS.some(header => normalizedHeaders.includes(header));

        if (hasSource && hasTarget) {
            return true;
        }

        return LINK_FILE_NAME_HINT.test(fileName) && normalizedHeaders.length >= 2;
    }

    private looksLikeNode(headers: string[], fileName: string): boolean {
        const normalizedHeaders = headers.map(header => header.trim().toLowerCase()).filter(Boolean);

        if (NODE_FILE_NAME_HINT.test(fileName)) {
            return true;
        }

        if (NODE_ID_HEADERS.some(header => normalizedHeaders.includes(header))) {
            return true;
        }

        if (NODE_SEQUENCE_HEADERS.some(header => normalizedHeaders.includes(header))) {
            return true;
        }

        return normalizedHeaders.length > 0;
    }

    private requireAllowedKind(kind: unknown, index: number): EmbedFileKind {
        if (typeof kind !== 'string' || !ALLOWED_KINDS.has(kind)) {
            throw new Error(`File ${index + 1} used an unsupported kind.`);
        }

        return kind as EmbedFileKind;
    }

    private requireString(value: unknown, fieldName: string): string {
        if (typeof value !== 'string' || !value.trim()) {
            throw new Error(`Missing required string field "${fieldName}".`);
        }

        return value.trim();
    }

    private sanitizeObject(value: unknown, path: string): any {
        if (value === null || value === undefined) {
            return value;
        }

        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            return value;
        }

        if (value instanceof ArrayBuffer) {
            return value;
        }

        if (Array.isArray(value)) {
            return value.map((item, index) => this.sanitizeObject(item, `${path}[${index}]`));
        }

        if (!this.isPlainObject(value)) {
            throw new Error(`Unsupported object type encountered at "${path}".`);
        }

        const output: Record<string, unknown> = {};
        Object.entries(value).forEach(([key, nestedValue]) => {
            if (FORBIDDEN_OBJECT_KEYS.has(key)) {
                throw new Error(`Forbidden object key encountered at "${path}.${key}".`);
            }
            output[key] = this.sanitizeObject(nestedValue, `${path}.${key}`);
        });
        return output;
    }

    private isPlainObject(value: unknown): value is Record<string, unknown> {
        if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof ArrayBuffer) {
            return false;
        }

        const prototype = Object.getPrototypeOf(value);
        return prototype === Object.prototype || prototype === null;
    }
}
