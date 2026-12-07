export type TransmissionChainLineStyle = 'Stepped' | 'Straight' | 'Curved' | 'Fanout';
export type TransmissionChainUndatedPosition = 'Hide' | 'Start' | 'End';
export type TransmissionChainLinkPlacement = 'Overlapping' | 'Adjacent';
type LegacyTransmissionChainChartMode = 'contact' | 'genetic' | 'combined';
export type TransmissionChainChartId = 'first' | 'second';
export type TransmissionChainLinkCategory = 'contact' | 'genetic' | 'duo';
export interface TransmissionChainChartSettings {
    visible: boolean;
    origins: string[] | null;
    categories: TransmissionChainLinkCategory[];
}
export type TransmissionChainCharts = Record<TransmissionChainChartId, TransmissionChainChartSettings>;

export function createTransmissionChainCharts(): TransmissionChainCharts {
    return {
        first: { visible: true, origins: null, categories: ['contact', 'duo'] },
        second: { visible: false, origins: null, categories: ['contact', 'duo'] }
    };
}

export function transmissionChainChartTitle(categories: TransmissionChainLinkCategory[]): string {
    const contact = categories.includes('contact');
    const genetic = categories.includes('genetic');
    const duo = categories.includes('duo');
    const evidence = [contact ? 'Contact Tracing' : '', genetic ? 'Genetic Distance' : ''].filter(Boolean).join(' and ');
    if (duo) return evidence ? `${evidence} with Duo-Links` : 'Duo-Links only';
    return evidence ? `${evidence}${contact && genetic ? '' : ' only'}` : 'No Links Selected';
}

export interface TransmissionChainCamera {
    centerX: number;
    centerY: number;
    graphUnitsPerPixel: number;
}

export function normalizeTransmissionChainCamera(value: any): TransmissionChainCamera | null {
    const centerX = Number(value?.centerX);
    const centerY = Number(value?.centerY);
    const graphUnitsPerPixel = Number(value?.graphUnitsPerPixel);
    if (!Number.isFinite(centerX) || !Number.isFinite(centerY)
        || !Number.isFinite(graphUnitsPerPixel) || graphUnitsPerPixel <= 0) return null;
    return { centerX, centerY, graphUnitsPerPixel };
}

/** Presentation settings owned by the Explorer, independent of the 2D network. */
export interface TransmissionChainSettings extends Record<string, any> {
    'transmission-chain-date-field': string;
    'transmission-chain-undated-position': TransmissionChainUndatedPosition;
    'transmission-chain-y-axis-field': string;
    'transmission-chain-axis-label-size': number;
    'transmission-chain-timeline-width'?: number;
    'transmission-chain-link-origins': string[] | null;
    charts: TransmissionChainCharts;
    'transmission-chain-line-style': TransmissionChainLineStyle;
    'transmission-chain-link-placement': TransmissionChainLinkPlacement;
    'transmission-chain-link-gap': number;
    'transmission-chain-node-radius': number;
    'transmission-chain-link-width': number;
    pinned: boolean;
    camera?: TransmissionChainCamera;
    positions?: Record<string, { x: number; y: number }>;
}

export function createTransmissionChainSettings(): TransmissionChainSettings {
    return {
        'transmission-chain-date-field': 'None',
        'transmission-chain-undated-position': 'Hide',
        'transmission-chain-y-axis-field': 'None',
        'transmission-chain-axis-label-size': 14,
        'transmission-chain-link-origins': null,
        charts: createTransmissionChainCharts(),
        'transmission-chain-line-style': 'Stepped',
        'transmission-chain-link-placement': 'Overlapping',
        'transmission-chain-link-gap': 3,
        'transmission-chain-node-radius': 50,
        'transmission-chain-link-width': 12,
        'node-label-variable': 'None',
        'node-label-size': 16,
        'node-label-orientation': 'Right',
        'node-tooltip-variable': ['_id'],
        'node-radius-variable': 'None',
        'node-radius-min': 15,
        'node-radius-max': 85,
        'node-border-width': 2,
        'node-highlight': true,
        'link-label-variable': 'None',
        'link-label-size': 16,
        'link-label-decimal-length': 3,
        'link-tooltip-variable': [],
        'link-width-variable': 'None',
        'link-width-min': 0.3,
        'link-width-max': 15,
        'link-width-reciprocal': false,
        'link-directed': false,
        'link-bidirectional': false,
        'link-opacity': 1,
        'link-opacity-override-enabled': false,
        'network-export-filename': 'Transmission Chain Explorer',
        'network-export-filetype': 'png',
        'network-export-scale': 1,
        'network-export-quality': 0.92,
        pinned: false
    };
}

export function getTransmissionChainSettings(style: any): TransmissionChainSettings {
    const legacyOrigins = !style.transmissionChain?.charts && Array.isArray(style.transmissionChain?.['transmission-chain-link-origins'])
        ? style.transmissionChain['transmission-chain-link-origins'] : null;
    if (!style.transmissionChain || typeof style.transmissionChain !== 'object' || Array.isArray(style.transmissionChain)) {
        style.transmissionChain = createTransmissionChainSettings();
    } else {
        for (const [key, value] of Object.entries(createTransmissionChainSettings())) {
            if (style.transmissionChain[key] === undefined) style.transmissionChain[key] = value;
        }
    }
    if (!['Hide', 'Start', 'End'].includes(style.transmissionChain['transmission-chain-undated-position'])) {
        style.transmissionChain['transmission-chain-undated-position'] = 'Hide';
    }
    if (!['Overlapping', 'Adjacent'].includes(style.transmissionChain['transmission-chain-link-placement'])) {
        style.transmissionChain['transmission-chain-link-placement'] = 'Overlapping';
    }
    const gap = Number(style.transmissionChain['transmission-chain-link-gap']);
    style.transmissionChain['transmission-chain-link-gap'] = Number.isFinite(gap) ? Math.max(0, Math.min(12, gap)) : 3;
    const defaults = createTransmissionChainCharts();
    let charts = style.transmissionChain.charts;
    if (charts && !charts.first && (charts.contact || charts.genetic || charts.combined)) {
        const modes: LegacyTransmissionChainChartMode[] = ['combined', 'contact', 'genetic'];
        const firstMode = modes.find(mode => charts[mode]?.visible) || 'combined';
        const secondMode = (['genetic', 'contact', 'combined'] as LegacyTransmissionChainChartMode[]).find(mode => mode !== firstMode && charts[mode]?.visible)
            || (firstMode === 'genetic' ? 'contact' : 'genetic');
        const visible = modes.some(mode => charts[mode]?.visible);
        charts = style.transmissionChain.charts = {
            first: { ...defaults.first, ...charts[firstMode], mode: firstMode, visible },
            second: { ...defaults.second, ...charts[secondMode], mode: secondMode, visible }
        };
    }
    if (!charts || typeof charts !== 'object' || Array.isArray(charts)) style.transmissionChain.charts = defaults;
    for (const kind of Object.keys(defaults) as TransmissionChainChartId[]) {
        const chart = style.transmissionChain.charts[kind];
        if (!chart || typeof chart !== 'object' || Array.isArray(chart)) {
            style.transmissionChain.charts[kind] = defaults[kind];
            continue;
        }
        chart.visible = typeof chart.visible === 'boolean' ? chart.visible : defaults[kind].visible;
        chart.origins = Array.isArray(chart.origins) ? chart.origins.map(String) : null;
        chart.categories = Array.isArray(chart.categories)
            ? chart.categories.filter(category => ['contact', 'genetic', 'duo'].includes(category)) : defaults[kind].categories;
        // Older dedicated views projected only their own evidence, regardless of
        // the combined-view checkboxes saved alongside them.
        if (chart.mode === 'contact') chart.categories = ['contact'];
        if (chart.mode === 'genetic') chart.categories = ['genetic'];
        delete chart.mode;
    }
    if (legacyOrigins) {
        style.transmissionChain.charts.first.origins = [...legacyOrigins];
        style.transmissionChain.charts.first.categories = ['contact', 'genetic', 'duo'];
    }
    return style.transmissionChain;
}
