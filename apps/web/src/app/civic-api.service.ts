import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import {
  ZipcodeAnalysisRequest,
  ZipcodeAnalysisResponse,
} from '@civic-visibility/libs';

@Injectable({ providedIn: 'root' })
export class CivicApiService {
  private readonly http = inject(HttpClient);

  analyzeZipcode(zipCode: string): Observable<ZipcodeAnalysisResponse> {
    const payload: ZipcodeAnalysisRequest = { zipCode };
    return this.http.post<ZipcodeAnalysisResponse>(
      '/api/zipcode/analyze',
      payload
    );
  }
}
