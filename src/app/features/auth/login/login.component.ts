import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { MasterDataService } from '../../../core/services/master-data.service';
import {
  allowedEmailDomainValidator,
  trimmedMinLengthValidator,
} from '../../../core/utils/form-validators.util';

type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [ReactiveFormsModule],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  readonly masterData = inject(MasterDataService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly mode = signal<AuthMode>('signin');
  readonly showPassword = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly infoMessage = signal<string | null>(null);
  readonly isSubmitting = signal<boolean>(false);

  readonly isSignUp = computed(() => this.mode() === 'signup');
  readonly isForgot = computed(() => this.mode() === 'forgot');
  readonly isReset = computed(() => this.mode() === 'reset');

  readonly form: FormGroup = this.fb.group({
    fullName: ['', [Validators.maxLength(100)]],
    email: [
      '',
      [
        Validators.required,
        Validators.email,
        allowedEmailDomainValidator(() => this.masterData.allowedEmailDomain()),
      ],
    ],
    password: ['', [Validators.required, Validators.minLength(6)]],
  });

  constructor() {
    effect(() => {
      if (this.authService.isRecoveryMode?.()) {
        this.switchMode('reset');
      }
    });
  }

  ngOnInit(): void {
    void this.masterData.load().then(() => {
      this.form.get('email')?.updateValueAndValidity({ emitEvent: false });
    });
    const modeParam = this.route.snapshot.queryParamMap.get('mode');
    if (modeParam === 'reset' || this.authService.isRecoveryMode?.()) {
      this.switchMode('reset');
    }
  }

  switchMode(nextMode: AuthMode): void {
    if (this.mode() === nextMode) {
      return;
    }

    this.mode.set(nextMode);
    this.errorMessage.set(null);
    this.infoMessage.set(null);

    const fullNameCtrl = this.form.get('fullName');
    const emailCtrl = this.form.get('email');
    const passwordCtrl = this.form.get('password');

    if (nextMode === 'signup') {
      fullNameCtrl?.setValidators([
        Validators.required,
        trimmedMinLengthValidator(2),
        Validators.maxLength(100),
      ]);
      emailCtrl?.setValidators([
        Validators.required,
        Validators.email,
        allowedEmailDomainValidator(() => this.masterData.allowedEmailDomain()),
      ]);
      passwordCtrl?.setValidators([Validators.required, Validators.minLength(6)]);
    } else if (nextMode === 'forgot') {
      fullNameCtrl?.setValidators([Validators.maxLength(100)]);
      fullNameCtrl?.setValue('');
      emailCtrl?.setValidators([
        Validators.required,
        Validators.email,
        allowedEmailDomainValidator(() => this.masterData.allowedEmailDomain()),
      ]);
      passwordCtrl?.clearValidators();
      passwordCtrl?.setValue('');
    } else if (nextMode === 'reset') {
      fullNameCtrl?.clearValidators();
      fullNameCtrl?.setValue('');
      emailCtrl?.clearValidators();
      passwordCtrl?.setValidators([Validators.required, Validators.minLength(6)]);
      passwordCtrl?.setValue('');
    } else {
      fullNameCtrl?.setValidators([Validators.maxLength(100)]);
      fullNameCtrl?.setValue('');
      emailCtrl?.setValidators([
        Validators.required,
        Validators.email,
        allowedEmailDomainValidator(() => this.masterData.allowedEmailDomain()),
      ]);
      passwordCtrl?.setValidators([Validators.required, Validators.minLength(6)]);
    }

    fullNameCtrl?.updateValueAndValidity();
    emailCtrl?.updateValueAndValidity();
    passwordCtrl?.updateValueAndValidity();
  }

  togglePasswordVisibility(): void {
    this.showPassword.update((v) => !v);
  }

  onTabKeydown(event: KeyboardEvent, currentTab: 'signin' | 'signup'): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return;
    }

    event.preventDefault();
    const nextTab = currentTab === 'signin' ? 'signup' : 'signin';
    this.switchMode(nextTab);

    const target = event.currentTarget as HTMLElement | null;
    const sibling =
      nextTab === 'signup'
        ? (target?.nextElementSibling as HTMLElement | null)
        : (target?.previousElementSibling as HTMLElement | null);
    sibling?.focus();
  }

  async onSubmit(): Promise<void> {
    if (this.isSubmitting()) {
      return;
    }

    this.errorMessage.set(null);
    this.infoMessage.set(null);

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { fullName, email, password } = this.form.value as {
      fullName: string;
      email: string;
      password: string;
    };

    this.isSubmitting.set(true);

    try {
      if (this.isForgot()) {
        const result = await this.authService.sendPasswordResetEmail(email);
        if (!result.success) {
          this.errorMessage.set(
            result.error || 'Unable to send recovery email.'
          );
          return;
        }
        this.switchMode('signin');
        this.infoMessage.set(
          `If an account exists for ${email.trim()}, password recovery instructions will be sent. Check your inbox.`
        );
        this.form.patchValue({ email: email.trim(), password: '' });
        return;
      }

      if (this.isReset()) {
        const result = await this.authService.updatePassword(password);
        if (!result.success) {
          this.errorMessage.set(
            result.error || 'Unable to update your password.'
          );
          return;
        }
        this.switchMode('signin');
        this.infoMessage.set(
          'Your password has been updated successfully. You can now sign in.'
        );
        return;
      }

      if (this.isSignUp()) {
        const result = await this.authService.signUp(fullName, email, password);
        if (!result.success) {
          this.errorMessage.set(result.error || 'Unable to register account.');
          return;
        }
        if (result.needsEmailConfirmation) {
          this.switchMode('signin');
          this.infoMessage.set(
            'Account created! Please check your email inbox to confirm your address, then sign in.'
          );
          this.form.patchValue({ email, password: '' });
          return;
        }
        await this.redirectAfterLogin();
      } else {
        const result = await this.authService.signIn(email, password);
        if (!result.success) {
          this.errorMessage.set(
            result.error || 'Invalid email or password.'
          );
          return;
        }
        await this.redirectAfterLogin();
      }
    } finally {
      this.isSubmitting.set(false);
    }
  }

  private async redirectAfterLogin(): Promise<void> {
    const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
    if (
      returnUrl &&
      returnUrl.startsWith('/') &&
      !returnUrl.startsWith('//') &&
      !returnUrl.startsWith('/login')
    ) {
      await this.router.navigateByUrl(returnUrl);
      return;
    }

    const defaultRoute = this.authService.isSuperAdmin()
      ? '/admin/approvals'
      : '/dashboard';
    await this.router.navigate([defaultRoute]);
  }
}
