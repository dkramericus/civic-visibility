import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { App } from './app';
import { CivicApiService } from './civic-api.service';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        {
          provide: CivicApiService,
          useValue: {
            analyzeZipcode: () =>
              of({
                cache: { hit: false },
                district: 'AZ-03',
                officials: [],
                pendingBills: [],
                recentlyPassedBills: [],
                stateCode: 'AZ',
                verified: true,
                zipCode: '85001',
              }),
          },
        },
      ],
    }).compileComponents();
  });

  it('should render title', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain(
      'District Insight by ZIP Code'
    );
  });
});
