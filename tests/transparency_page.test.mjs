import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSourceAttributionMarkup, initSourceAttribution } from '../js/pages/transparency.js';

test('source attribution renders counts and source status from meta', () => {
    const markup = buildSourceAttributionMarkup({
        meta: {
            built_at: '2026-12-05T00:00:00Z',
            tables: { pathogens: 53, effectors: 246, external_identifiers: 390 },
            external_sources: [
                { name: 'intact', status: 'skipped', license: 'CC BY 4.0' },
                { name: 'phibase', status: 'integrated' },
            ],
        },
    });

    assert.match(markup, /id="source-attribution"/);
    assert.match(markup, /2026-12-05T00:00:00Z/);
    assert.match(markup, /53 pathogens/);
    assert.match(markup, /246 effectors/);
    assert.match(markup, /390 external identifiers/);
    assert.match(markup, /intact &mdash; skipped, CC BY 4\.0/);
    assert.match(markup, /phibase &mdash; integrated/);
    assert.doesNotMatch(markup, /<table/);
});

test('source attribution escapes untrusted meta values', () => {
    const markup = buildSourceAttributionMarkup({
        meta: {
            built_at: '"><script>alert(1)</script>',
            external_sources: [{ name: '<img src=x onerror=alert(1)>', status: 'ok' }],
        },
    });

    assert.doesNotMatch(markup, /<script>/);
    assert.doesNotMatch(markup, /<img/);
    assert.match(markup, /&lt;script&gt;/);
    assert.match(markup, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('source attribution is omitted without a meta block', () => {
    assert.equal(buildSourceAttributionMarkup(null), '');
    assert.equal(buildSourceAttributionMarkup({}), '');
    assert.equal(buildSourceAttributionMarkup({ meta: {} }), '');
});

test('source attribution mounts from the raw dataset and degrades on failure', async () => {
    const mount = { innerHTML: '' };
    const okFetch = async () => ({
        ok: true,
        json: async () => ({ meta: { tables: { pathogens: 53 } } }),
    });
    const markup = await initSourceAttribution({ fetchImpl: okFetch, mount });
    assert.match(markup, /53 pathogens/);
    assert.match(mount.innerHTML, /id="source-attribution"/);

    const failed = { innerHTML: '' };
    const failFetch = async () => ({ ok: false, status: 404 });
    assert.equal(await initSourceAttribution({ fetchImpl: failFetch, mount: failed }), null);
    assert.match(failed.innerHTML, /Source attribution unavailable: HTTP 404/);
});
