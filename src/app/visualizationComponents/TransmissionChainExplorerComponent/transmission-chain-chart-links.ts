import type { TransmissionChainChartSettings, TransmissionChainLinkCategory } from './transmission-chain-settings';

export function transmissionChainOrigins(link: any): string[] {
    const values = Array.isArray(link?.origin) ? link.origin : [link?.origin];
    return [...new Set<string>(values.map(value => String(value || '').trim()).filter(Boolean))];
}

/** Source provenance, rather than filenames or a distance of zero, identifies genetic evidence. */
export function transmissionChainDistanceOrigins(links: any[], getDistanceOrigins: (link: any) => string[]): Set<string> {
    const origins = new Set<string>();
    links.forEach(link => {
        const known = getDistanceOrigins(link);
        const values = known.length ? known : link.hasDistance === true ? transmissionChainOrigins(link) : [];
        values.forEach(origin => { if (String(origin).trim()) origins.add(String(origin).trim()); });
    });
    return origins;
}

export function isTransmissionChainGeneticOrigin(origin: string, distanceOrigins: Set<string>): boolean {
    return [...distanceOrigins].some(distanceOrigin => origin.includes(distanceOrigin));
}

export function transmissionChainLinkCategory(link: any, distanceOrigins: Set<string>): TransmissionChainLinkCategory {
    const origins = transmissionChainOrigins(link);
    const genetic = origins.some(origin => isTransmissionChainGeneticOrigin(origin, distanceOrigins));
    const contact = origins.some(origin => !isTransmissionChainGeneticOrigin(origin, distanceOrigins));
    return genetic ? contact ? 'duo' : 'genetic' : 'contact';
}

/** Contact/genetic enable evidence layers, including their component of a shared pair.
 * Duo adds both layers for shared pairs even when one standalone evidence layer is off. */
export function transmissionChainChartLinks(links: any[], settings: TransmissionChainChartSettings, distanceOrigins: Set<string>): any[] {
    const selected = new Set(settings.origins || []);
    return links.flatMap(link => {
        const category = transmissionChainLinkCategory(link, distanceOrigins);
        const includeDuo = category === 'duo' && settings.categories.includes('duo');
        const origins = transmissionChainOrigins(link).filter(origin => selected.has(origin)
            && (includeDuo || settings.categories.includes(isTransmissionChainGeneticOrigin(origin, distanceOrigins) ? 'genetic' : 'contact')));
        return origins.length ? [{ ...link, origin: origins, transmissionChainCategory: category }] : [];
    });
}
