import { isTransmissionChainGeneticOrigin, transmissionChainChartLinks, transmissionChainLinkCategory, transmissionChainOrigins } from './transmission-chain-chart-links';
import type { TransmissionChainChartId, TransmissionChainChartSettings, TransmissionChainLinkCategory } from './transmission-chain-settings';

export const TRANSMISSION_CHAIN_EVIDENCE_LABELS: Record<TransmissionChainLinkCategory, string> = {
    contact: 'Contact tracing only', genetic: 'Genetic only', duo: 'Duo-link'
};

export interface TransmissionChainConnectionChart {
    kind: TransmissionChainChartId;
    label: string;
    title: string;
    settings: TransmissionChainChartSettings;
}

export interface TransmissionChainConnection {
    nodeId: string;
    nodeLabel: string;
    category: TransmissionChainLinkCategory;
    origins: string[];
    contactOrigins: string[];
    geneticOrigins: string[];
    distances: number[];
    visible: boolean;
    charts: {
        kind: TransmissionChainChartId;
        label: string;
        title: string;
        category: TransmissionChainLinkCategory | null;
        evidence: string;
        explanation: string;
        origins: string[];
    }[];
}

const endpointId = (endpoint: any): string => String(endpoint?._id ?? endpoint?.id ?? endpoint ?? '');
const uniqueOrigins = (links: any[]): string[] => [...new Set(links.flatMap(transmissionChainOrigins))].sort();

/** Explain logical node pairs before the renderer splits their origins into colored edges. */
export function explainTransmissionChainConnections(
    nodeId: string,
    links: any[],
    nodeLabels: Map<string, string>,
    charts: TransmissionChainConnectionChart[],
    distanceOrigins: Set<string>
): TransmissionChainConnection[] {
    const pairs = new Map<string, any[]>();
    for (const link of links) {
        const source = endpointId(link.source);
        const target = endpointId(link.target);
        const other = source === nodeId ? target : target === nodeId ? source : null;
        if (!other || other === nodeId || !nodeLabels.has(other)) continue;
        if (!pairs.has(other)) pairs.set(other, []);
        pairs.get(other).push(link);
    }
    return [...pairs].map(([other, pairLinks]) => {
        const origins = uniqueOrigins(pairLinks);
        const category = transmissionChainLinkCategory({ origin: origins }, distanceOrigins);
        const contactOrigins = origins.filter(origin => !isTransmissionChainGeneticOrigin(origin, distanceOrigins));
        const geneticOrigins = origins.filter(origin => isTransmissionChainGeneticOrigin(origin, distanceOrigins));
        // A contact importer may store distance=0 as a placeholder. Only actual
        // distance-backed evidence can supply a value, including a genuine zero.
        const distances = [...new Set<number>(pairLinks.filter(link => link.hasDistance === true
            && transmissionChainOrigins(link).some(origin => isTransmissionChainGeneticOrigin(origin, distanceOrigins))
            && link.distance !== null && link.distance !== undefined && String(link.distance).trim() !== '')
            .map(link => Number(link.distance)).filter(Number.isFinite))].sort((a, b) => a - b);
        const displays = charts.map(chart => {
            const shownOrigins = uniqueOrigins(transmissionChainChartLinks(pairLinks, chart.settings, distanceOrigins));
            const shownCategory = shownOrigins.length ? transmissionChainLinkCategory({ origin: shownOrigins }, distanceOrigins) : null;
            const selectedOrigins = new Set(chart.settings.origins || []);
            let explanation = 'Contact-tracing and genetic evidence are displayed.';
            if (!shownCategory) {
                explanation = origins.some(origin => selectedOrigins.has(origin))
                    ? 'The supporting evidence types are turned off.' : 'The supporting origins are not selected.';
            } else if (category === 'duo' && shownCategory !== 'duo') {
                const missing = shownCategory === 'contact' ? geneticOrigins : contactOrigins;
                const label = shownCategory === 'contact' ? 'Genetic' : 'Contact-tracing';
                explanation = missing.some(origin => selectedOrigins.has(origin))
                    ? `${label} evidence is turned off.` : `${label} origins are not selected.`;
            } else if (shownCategory !== 'duo') {
                explanation = shownCategory === 'contact' ? 'Contact-tracing evidence is displayed.' : 'Genetic evidence is displayed.';
            }
            return {
                kind: chart.kind, label: chart.label, title: chart.title, category: shownCategory,
                evidence: !shownCategory ? 'Not shown' : category === 'duo' && shownCategory !== 'duo'
                    ? `${shownCategory === 'contact' ? 'Contact tracing' : 'Genetic'} component only`
                    : TRANSMISSION_CHAIN_EVIDENCE_LABELS[shownCategory],
                explanation, origins: shownOrigins
            };
        });
        return {
            nodeId: other, nodeLabel: nodeLabels.get(other), category, origins,
            contactOrigins, geneticOrigins, distances, charts: displays,
            visible: displays.some(chart => chart.category !== null)
        };
    }).sort((a, b) => a.nodeLabel.localeCompare(b.nodeLabel, undefined, { numeric: true }) || a.nodeId.localeCompare(b.nodeId));
}
