import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

/**
 * Validates that a string value has at least `minLength` non-whitespace characters,
 * aligning Angular forms with Postgres `char_length(trim(...))` checks.
 */
export function trimmedMinLengthValidator(minLength: number): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const raw = control.value;
    if (typeof raw !== 'string' || raw.length === 0) {
      return null;
    }
    const actualLength = raw.trim().length;
    return actualLength < minLength
      ? { trimmedMinLength: { requiredLength: minLength, actualLength } }
      : null;
  };
}

/**
 * Validates that an entered email address matches the backend-configured
 * allowed domain (from `app_settings.allowed_email_domain`).
 */
export function allowedEmailDomainValidator(
  getAllowedDomain: () => string
): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const raw = control.value;
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      return null;
    }

    const expectedDomain = getAllowedDomain().trim().toLowerCase();
    if (!expectedDomain) {
      return null;
    }

    const parts = raw.trim().toLowerCase().split('@');
    if (parts.length !== 2 || !parts[0] || parts[1] !== expectedDomain) {
      return { allowedEmailDomain: { expectedDomain } };
    }
    return null;
  };
}
