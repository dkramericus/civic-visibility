import express, { Request, Response } from 'express';
import OpenAI from 'openai';
import validator from 'validator';

import {
  BillSummary,
  DistrictBill,
  Official,
  ZIPCODE_PATTERN,
  ZipcodeAnalysisResponse,
} from '@civic-visibility/libs';

const host = process.env.HOST ?? 'localhost';
const port = process.env.PORT ? Number(process.env.PORT) : 3333;
const districtCacheTtlMs = 1000 * 60 * 30;
const maxBillsPerBucket = 6;
const openAiModel = process.env.OPENAI_MODEL ?? 'gpt-4.1-mini';

interface ZippopotamResponse {
  'post code': string;
  places: Array<{
    latitude: string;
    longitude: string;
    'place name': string;
    state: string;
    'state abbreviation': string;
  }>;
}

interface CensusGeocoderResponse {
  result?: {
    geographies?: Record<string, Array<Record<string, string>>>;
  };
}

interface GovTrackRoleResponse {
  objects: GovTrackRole[];
}

interface GovTrackRole {
  congress_numbers?: number[];
  district: number | null;
  party: string;
  person: {
    link: string;
    name: string;
  };
  phone?: string;
  role_type: 'representative' | 'senator';
  state: string;
  website?: string;
}

interface GovTrackBillResponse {
  objects: GovTrackBill[];
}

interface GovTrackBill {
  congress: number;
  current_status: string;
  current_status_date: string;
  display_number: string;
  introduced_date: string;
  is_alive: boolean;
  link: string;
  sponsor?: {
    name: string;
  };
  title: string;
  title_without_number?: string;
}

interface ResolvedOfficial extends Official {
  personId: string;
}

interface DistrictLegislationCacheEntry {
  cachedAt: number;
  pendingBills: DistrictBill[];
  recentlyPassedBills: DistrictBill[];
}

interface ZipLookupResult {
  latitude: number;
  longitude: number;
  placeName: string;
  stateCode: string;
}

interface DistrictLookupResult {
  congressionalSession: number;
  district: string;
}

class DistrictLegislationCache {
  private readonly store = new Map<string, DistrictLegislationCacheEntry>();

  get(key: string): DistrictLegislationCacheEntry | null {
    const existing = this.store.get(key);
    if (!existing) {
      return null;
    }

    if (Date.now() - existing.cachedAt > districtCacheTtlMs) {
      this.store.delete(key);
      return null;
    }

    return existing;
  }

  set(key: string, value: Omit<DistrictLegislationCacheEntry, 'cachedAt'>): void {
    this.store.set(key, {
      cachedAt: Date.now(),
      pendingBills: value.pendingBills,
      recentlyPassedBills: value.recentlyPassedBills,
    });
  }
}

class BillSummarizer {
  private readonly client: OpenAI | null;

  constructor() {
    this.client = process.env.OPENAI_API_KEY
      ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
      : null;
  }

  async summarize(bill: GovTrackBill): Promise<BillSummary> {
    if (this.client) {
      try {
        return await this.summarizeWithOpenAi(bill);
      } catch (error) {
        console.warn(
          'LLM summary failed, using heuristic summary instead:',
          error
        );
      }
    }

    return summarizeHeuristically(bill);
  }

  private async summarizeWithOpenAi(bill: GovTrackBill): Promise<BillSummary> {
    const client = this.client;
    if (!client) {
      return summarizeHeuristically(bill);
    }

    const prompt = [
      'Summarize this U.S. federal bill as strict JSON.',
      'Return exactly this shape:',
      '{"synopsis":"...", "pros":["..."], "cons":["..."], "mostBenefited":["..."], "leastBenefited":["..."]}',
      'Use concise, neutral statements. Each list should have 2-4 short items.',
      '',
      `Bill number: ${bill.display_number}`,
      `Title: ${bill.title}`,
      `Current status: ${bill.current_status}`,
      `Status date: ${bill.current_status_date}`,
      `Description: ${bill.title_without_number ?? bill.title}`,
    ].join('\n');

    const response = await client.responses.create({
      model: openAiModel,
      input: [
        {
          role: 'system',
          content:
            'You are a legislative policy analyst. Do not include markdown or commentary.',
        },
        { role: 'user', content: prompt },
      ],
    });

    const parsed = safeParseSummary(response.output_text);
    if (!parsed) {
      return summarizeHeuristically(bill);
    }

    return {
      ...parsed,
      model: openAiModel,
    };
  }
}

const legislationCache = new DistrictLegislationCache();
const summarizer = new BillSummarizer();
const app = express();

app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.send({
    ok: true,
    service: 'civic-visibility-api',
    timestamp: new Date().toISOString(),
  });
});

app.post(
  '/api/zipcode/analyze',
  async (
    req: Request<unknown, unknown, { zipCode?: string }>,
    res: Response
  ) => {
    const normalizedZip = normalizeZipcode(req.body?.zipCode);

    if (!normalizedZip) {
      res.status(400).send({
        error: 'zipCode must be a 5-digit US ZIP code.',
      });
      return;
    }

    try {
      const zipLookup = await verifyZipcode(normalizedZip);
      if (!zipLookup) {
        res.status(404).send({
          error: 'ZIP code was not found in the verification service.',
        });
        return;
      }

      const districtLookup = await lookupCongressionalDistrict(zipLookup);
      const districtKey = `${zipLookup.stateCode}-${districtLookup.district}`;
      const cached = legislationCache.get(districtKey);

      const officialsResult = await lookupOfficialsForDistrict(
        zipLookup.stateCode,
        districtLookup.district
      );

      const legislation =
        cached ??
        (await lookupDistrictLegislation(
          officialsResult.officials,
          officialsResult.congressNumber ?? districtLookup.congressionalSession
        ));

      if (!cached) {
        legislationCache.set(districtKey, legislation);
      }

      const response: ZipcodeAnalysisResponse = {
        cache: {
          cachedAt: new Date((cached ?? legislation).cachedAt).toISOString(),
          hit: Boolean(cached),
        },
        district: `${zipLookup.stateCode}-${districtLookup.district}`,
        officials: officialsResult.officials.map(toPublicOfficial),
        pendingBills: legislation.pendingBills,
        recentlyPassedBills: legislation.recentlyPassedBills,
        stateCode: zipLookup.stateCode,
        verified: true,
        zipCode: normalizedZip,
      };

      res.send(response);
    } catch (error) {
      console.error('zipcode analysis failed', error);
      res.status(502).send({
        error:
          'Unable to complete zipcode analysis from civic data sources right now.',
      });
    }
  }
);

app.use('/api/*', (_req, res) => {
  res.status(404).send({ error: 'Unknown API route.' });
});

app.listen(port, host, () => {
  console.log(`[ ready ] http://${host}:${port}`);
});

function normalizeZipcode(value: string | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  if (!ZIPCODE_PATTERN.test(normalized)) {
    return null;
  }

  if (!validator.isPostalCode(normalized, 'US')) {
    return null;
  }

  return normalized;
}

async function verifyZipcode(zipCode: string): Promise<ZipLookupResult | null> {
  const url = `https://api.zippopotam.us/us/${zipCode}`;

  const response = await fetch(url, {
    headers: {
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(10_000),
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`ZIP verification failed with status ${response.status}`);
  }

  const payload = (await response.json()) as ZippopotamResponse;
  const place = payload.places?.[0];
  if (!place) {
    return null;
  }

  return {
    latitude: Number(place.latitude),
    longitude: Number(place.longitude),
    placeName: place['place name'],
    stateCode: place['state abbreviation'],
  };
}

async function lookupCongressionalDistrict(
  zipLookup: ZipLookupResult
): Promise<DistrictLookupResult> {
  const query = new URLSearchParams({
    benchmark: 'Public_AR_Current',
    format: 'json',
    vintage: 'Current_Current',
    x: String(zipLookup.longitude),
    y: String(zipLookup.latitude),
  });

  const url = `https://geocoding.geo.census.gov/geocoder/geographies/coordinates?${query.toString()}`;
  const payload = await fetchJson<CensusGeocoderResponse>(url);
  const geographies = payload.result?.geographies ?? {};

  const congressionalEntry = Object.entries(geographies).find(([key]) =>
    key.toLowerCase().includes('congressional district')
  )?.[1]?.[0];

  if (!congressionalEntry) {
    throw new Error('Unable to determine congressional district from geocoder');
  }

  const district =
    congressionalEntry.CD119 ?? congressionalEntry.BASENAME ?? congressionalEntry.GEOID?.slice(-2);
  const congressionalSession = Number(
    congressionalEntry.CDSESSN ?? '119'
  );

  return {
    congressionalSession,
    district: String(district).padStart(2, '0'),
  };
}

async function lookupOfficialsForDistrict(
  stateCode: string,
  district: string
): Promise<{ congressNumber?: number; officials: ResolvedOfficial[] }> {
  const districtNumber = String(Number(district));

  const [representativeResponse, senatorsResponse] = await Promise.all([
    fetchJson<GovTrackRoleResponse>(
      `https://www.govtrack.us/api/v2/role?current=true&state=${stateCode}&district=${districtNumber}&limit=1`
    ),
    fetchJson<GovTrackRoleResponse>(
      `https://www.govtrack.us/api/v2/role?current=true&state=${stateCode}&role_type=senator&limit=2`
    ),
  ]);

  const representative = representativeResponse.objects[0];
  const senators = senatorsResponse.objects;

  if (!representative) {
    throw new Error('No representative returned for district');
  }

  const allRoles = [representative, ...senators];

  const officials = allRoles
    .map(toResolvedOfficial)
    .filter((official): official is ResolvedOfficial => Boolean(official));

  return {
    congressNumber: representative.congress_numbers?.[0],
    officials,
  };
}

function toResolvedOfficial(role: GovTrackRole): ResolvedOfficial | null {
  const personId = extractPersonId(role.person.link);
  if (!personId) {
    return null;
  }

  return {
    chamber: role.role_type === 'representative' ? 'house' : 'senate',
    district:
      role.role_type === 'representative' && role.district !== null
        ? String(role.district)
        : undefined,
    name: role.person.name,
    party: role.party,
    personId,
    phone: role.phone,
    state: role.state,
    website: role.website,
  };
}

function toPublicOfficial(official: ResolvedOfficial): Official {
  return {
    chamber: official.chamber,
    district: official.district,
    name: official.name,
    party: official.party,
    phone: official.phone,
    state: official.state,
    website: official.website,
  };
}

function extractPersonId(link: string): string | null {
  const match = link.match(/\/(\d+)$/);
  return match?.[1] ?? null;
}

async function lookupDistrictLegislation(
  officials: ResolvedOfficial[],
  congressNumber: number
): Promise<DistrictLegislationCacheEntry> {
  const sponsorIds = officials.map((official) => official.personId);

  const sponsorBillSets = await Promise.all(
    sponsorIds.map((sponsorId) => fetchBillsForSponsor(sponsorId, congressNumber))
  );

  const allBills = dedupeBills(sponsorBillSets.flat());
  const pendingCandidates = allBills.filter(
    (bill) => bill.is_alive && !isRecentlyPassedBill(bill)
  );
  const recentlyPassedCandidates = allBills.filter(isRecentlyPassedBill);

  const pendingBills = await Promise.all(
    pendingCandidates.slice(0, maxBillsPerBucket).map(toDistrictBill)
  );
  const recentlyPassedBills = await Promise.all(
    recentlyPassedCandidates.slice(0, maxBillsPerBucket).map(toDistrictBill)
  );

  return {
    cachedAt: Date.now(),
    pendingBills,
    recentlyPassedBills,
  };
}

async function fetchBillsForSponsor(
  sponsorId: string,
  congressNumber: number
): Promise<GovTrackBill[]> {
  const params = new URLSearchParams({
    congress: String(congressNumber),
    limit: '25',
    sort: '-introduced_date',
    sponsor: sponsorId,
  });

  const response = await fetchJson<GovTrackBillResponse>(
    `https://www.govtrack.us/api/v2/bill?${params.toString()}`
  );

  return response.objects ?? [];
}

function dedupeBills(bills: GovTrackBill[]): GovTrackBill[] {
  const seen = new Set<string>();
  const deduped: GovTrackBill[] = [];

  for (const bill of bills) {
    const key = `${bill.congress}-${bill.display_number}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(bill);
  }

  return deduped;
}

function isRecentlyPassedBill(bill: GovTrackBill): boolean {
  const normalizedStatus = bill.current_status.toLowerCase();
  return (
    normalizedStatus.includes('pass') ||
    normalizedStatus.includes('enacted') ||
    normalizedStatus.includes('signed')
  );
}

async function toDistrictBill(bill: GovTrackBill): Promise<DistrictBill> {
  const summary = await summarizer.summarize(bill);

  return {
    id: `${bill.congress}-${bill.display_number}`,
    introducedDate: bill.introduced_date,
    number: bill.display_number,
    sponsorName: bill.sponsor?.name ?? 'Unknown',
    status: bill.current_status,
    statusDate: bill.current_status_date,
    summary,
    title: bill.title,
    url: bill.link,
  };
}

function summarizeHeuristically(bill: GovTrackBill): BillSummary {
  const conciseTitle = stripBillPrefix(bill.title);

  return {
    cons: [
      'Potential implementation costs may affect federal spending priorities.',
      'Text details may evolve during committee and floor revisions.',
    ],
    leastBenefited: [
      'Stakeholders whose operations conflict with new obligations in the bill.',
      'Taxpayers if implementation requires substantial new funding.',
    ],
    model: 'heuristic-fallback',
    mostBenefited: [
      'Constituents and organizations aligned with the bill objective.',
      'Federal or state programs receiving explicit support in the bill.',
    ],
    pros: [
      'Creates a formal legislative vehicle for debate and potential reform.',
      'Can direct federal resources toward a specific public policy need.',
    ],
    synopsis: conciseTitle,
  };
}

function stripBillPrefix(title: string): string {
  const result = title.replace(/^[A-Z]\.[A-Z]\.\s+\d+:\s+/u, '').trim();
  return result.length > 0 ? result : title;
}

function safeParseSummary(raw: string): Omit<BillSummary, 'model'> | null {
  try {
    const parsed = JSON.parse(raw) as {
      cons?: unknown;
      leastBenefited?: unknown;
      mostBenefited?: unknown;
      pros?: unknown;
      synopsis?: unknown;
    };

    if (typeof parsed.synopsis !== 'string') {
      return null;
    }

    return {
      cons: toStringList(parsed.cons),
      leastBenefited: toStringList(parsed.leastBenefited),
      mostBenefited: toStringList(parsed.mostBenefited),
      pros: toStringList(parsed.pros),
      synopsis: parsed.synopsis,
    };
  } catch {
    return null;
  }
}

function toStringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((entry): entry is string => typeof entry === 'string');
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new Error(`Request failed (${response.status}) for ${url}`);
  }

  return (await response.json()) as T;
}
