export const ZIPCODE_PATTERN = /^\d{5}$/;

export interface ZipcodeAnalysisRequest {
  zipCode: string;
}

export interface Official {
  chamber: 'house' | 'senate';
  district?: string;
  name: string;
  party: string;
  phone?: string;
  state: string;
  website?: string;
}

export interface BillSummary {
  cons: string[];
  model: string;
  mostBenefited: string[];
  leastBenefited: string[];
  pros: string[];
  synopsis: string;
}

export interface DistrictBill {
  id: string;
  introducedDate: string;
  number: string;
  sponsorName: string;
  status: string;
  statusDate: string;
  summary: BillSummary;
  title: string;
  url: string;
}

export interface ZipcodeAnalysisResponse {
  cache: {
    cachedAt?: string;
    hit: boolean;
  };
  district: string;
  officials: Official[];
  pendingBills: DistrictBill[];
  recentlyPassedBills: DistrictBill[];
  stateCode: string;
  verified: boolean;
  zipCode: string;
}

export function isZipcodeAnalysisRequest(
  payload: unknown
): payload is ZipcodeAnalysisRequest {
  if (!payload || typeof payload !== 'object') {
    return false;
  }

  const zipCode = (payload as { zipCode?: unknown }).zipCode;
  return typeof zipCode === 'string' && ZIPCODE_PATTERN.test(zipCode.trim());
}
