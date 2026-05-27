import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { finalize } from 'rxjs';

import { ZIPCODE_PATTERN, ZipcodeAnalysisResponse } from '@civic-visibility/libs';
import { CivicApiService } from './civic-api.service';

@Component({
  imports: [CommonModule, ReactiveFormsModule],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  private readonly civicApi = inject(CivicApiService);

  readonly form = new FormGroup({
    zipCode: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(ZIPCODE_PATTERN)],
    }),
  });

  errorMessage = '';
  isLoading = false;
  result: ZipcodeAnalysisResponse | null = null;

  get zipCodeControl(): FormControl<string> {
    return this.form.controls.zipCode;
  }

  onZipCodeInput(value: string): void {
    const normalized = value.replace(/\D/g, '').slice(0, 5);
    this.zipCodeControl.setValue(normalized);
  }

  submitZipCode(): void {
    if (this.form.invalid || this.isLoading) {
      this.form.markAllAsTouched();
      return;
    }

    this.errorMessage = '';
    this.result = null;
    this.isLoading = true;

    const zipCode = this.zipCodeControl.value;

    this.civicApi
      .analyzeZipcode(zipCode)
      .pipe(finalize(() => (this.isLoading = false)))
      .subscribe({
        error: (error: unknown) => {
          this.errorMessage = extractErrorMessage(error);
        },
        next: (response) => {
          this.result = response;
        },
      });
  }

  billTrackBy(index: number, bill: { id: string }): string {
    return bill.id || String(index);
  }

  officialTrackBy(index: number, official: { name: string }): string {
    return `${official.name}-${index}`;
  }
}

function extractErrorMessage(error: unknown): string {
  if (
    error instanceof HttpErrorResponse &&
    error.error &&
    typeof error.error.error === 'string'
  ) {
    return error.error.error;
  }

  return 'Unable to analyze this ZIP code right now. Please try again.';
}
