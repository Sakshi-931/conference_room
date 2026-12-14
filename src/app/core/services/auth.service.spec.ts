import { TestBed } from '@angular/core/testing';
import type { User } from '@supabase/supabase-js';
import {
  AuthService,
  computeUserInitials,
  extractOwnProfilePhotoPath,
  validateProfilePhotoFile,
} from './auth.service';
import { SupabaseService } from './supabase.service';

function mockAuthUser(overrides: Partial<User> = {}): User {
  return {
    id: 'u-1',
    email: 'admin@techvgi.com',
    app_metadata: {},
    user_metadata: {},
    aud: 'authenticated',
    created_at: '2026-12-05T00:00:00Z',
    ...overrides,
  };
}

describe('AuthService', () => {
  let service: AuthService;
  let maybeSingleMock: ReturnType<typeof vi.fn>;
  let singleMock: ReturnType<typeof vi.fn>;
  let updateMock: ReturnType<typeof vi.fn>;
  let selectEqMock: ReturnType<typeof vi.fn>;
  let storageUploadMock: ReturnType<typeof vi.fn>;
  let storageRemoveMock: ReturnType<typeof vi.fn>;
  let storageGetPublicUrlMock: ReturnType<typeof vi.fn>;
  let rpcMock: ReturnType<typeof vi.fn>;
  let authApiMock: {
    getSession: ReturnType<typeof vi.fn>;
    onAuthStateChange: ReturnType<typeof vi.fn>;
    signInWithPassword: ReturnType<typeof vi.fn>;
    signUp: ReturnType<typeof vi.fn>;
    resetPasswordForEmail: ReturnType<typeof vi.fn>;
    updateUser: ReturnType<typeof vi.fn>;
    signOut: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    maybeSingleMock = vi.fn().mockResolvedValue({
      data: {
        id: 'u-1',
        full_name: 'Admin User',
        email: 'admin@techvgi.com',
        role: 'SUPER_ADMIN',
        avatar_url: null,
        created_at: '2026-12-05T00:00:00Z',
      },
      error: null,
    });
    singleMock = vi.fn().mockResolvedValue({
      data: {
        id: 'u-1',
        full_name: 'Admin User',
        email: 'admin@techvgi.com',
        role: 'SUPER_ADMIN',
        avatar_url: null,
        created_at: '2026-12-05T00:00:00Z',
      },
      error: null,
    });
    updateMock = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: singleMock,
        }),
      }),
    });
    selectEqMock = vi.fn().mockReturnValue({
      maybeSingle: maybeSingleMock,
    });
    storageUploadMock = vi.fn().mockResolvedValue({ error: null });
    storageRemoveMock = vi.fn().mockResolvedValue({ error: null });
    storageGetPublicUrlMock = vi.fn((path: string) => ({
      data: {
        publicUrl: `https://avokbljpldcvsxjelqmn.supabase.co/storage/v1/object/public/profile-photos/${path}`,
      },
    }));

    authApiMock = {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      resetPasswordForEmail: vi.fn().mockResolvedValue({ error: null }),
      updateUser: vi.fn().mockResolvedValue({ data: { user: {} }, error: null }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    };
    rpcMock = vi.fn().mockResolvedValue({ data: true, error: null });

    TestBed.configureTestingModule({
      providers: [
        AuthService,
        {
          provide: SupabaseService,
          useValue: {
            client: {
              auth: authApiMock,
              rpc: rpcMock,
              storage: {
                from: vi.fn().mockReturnValue({
                  upload: storageUploadMock,
                  remove: storageRemoveMock,
                  getPublicUrl: storageGetPublicUrlMock,
                }),
              },
              from: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnValue({
                  eq: selectEqMock,
                }),
                update: updateMock,
              }),
            },
          },
        },
      ],
    });

    service = TestBed.inject(AuthService);
  });

  it('should deduplicate concurrent loadProfile requests for the same user', async () => {
    service.currentUser.set(mockAuthUser());

    const [p1, p2] = await Promise.all([
      service.loadProfile('u-1'),
      service.loadProfile('u-1'),
    ]);

    expect(maybeSingleMock).toHaveBeenCalledTimes(1);
    expect(p1?.role).toBe('SUPER_ADMIN');
    expect(p2?.role).toBe('SUPER_ADMIN');
    expect(service.isSuperAdmin()).toBe(true);
  });

  it('should mark the active user profile loaded only after the profile request settles', async () => {
    service.currentUser.set(mockAuthUser());

    let resolveProfile!: (value: {
      data: {
        id: string;
        full_name: string;
        email: string;
        role: 'SUPER_ADMIN';
        created_at: string;
      };
      error: null;
    }) => void;
    maybeSingleMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveProfile = resolve;
      })
    );

    const profileRequest = service.loadProfile('u-1');
    expect(service.userProfileLoaded()).toBe(false);

    resolveProfile({
      data: {
        id: 'u-1',
        full_name: 'Admin User',
        email: 'admin@techvgi.com',
        role: 'SUPER_ADMIN',
        created_at: '2026-12-05T00:00:00Z',
      },
      error: null,
    });
    await profileRequest;

    expect(service.userProfileLoaded()).toBe(true);
  });

  it('should signIn and load profile cleanly', async () => {
    authApiMock.signInWithPassword.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@techvgi.com' } },
      error: null,
    });

    const result = await service.signIn(' admin@techvgi.com ', 'secret123');

    expect(result.success).toBe(true);
    expect(authApiMock.signInWithPassword).toHaveBeenCalledWith({
      email: 'admin@techvgi.com',
      password: 'secret123',
    });
    expect(service.isAuthenticated()).toBe(true);
    expect(service.isSuperAdmin()).toBe(true);
  });

  it('should clear session signals immediately with tab-local signOut scope', async () => {
    service.currentUser.set(mockAuthUser());
    await service.signOut();

    expect(authApiMock.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(service.currentUser()).toBeNull();
    expect(service.currentProfile()).toBeNull();
    expect(service.isAuthenticated()).toBe(false);
  });

  it('should request a password reset without checking whether the email is registered', async () => {
    const resetRes = await service.sendPasswordResetEmail(' viraj@techvgi.com ');
    expect(resetRes.success).toBe(true);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(authApiMock.resetPasswordForEmail).toHaveBeenCalledWith(
      'viraj@techvgi.com',
      expect.any(Object)
    );
  });

  it('should return the same neutral result for an unknown account', async () => {
    authApiMock.resetPasswordForEmail.mockResolvedValueOnce({
      error: {
        status: 404,
        code: 'user_not_found',
        message: 'User not found',
      },
    });

    const resetRes = await service.sendPasswordResetEmail('missing@techvgi.com');

    expect(resetRes.success).toBe(true);
    expect(resetRes.error).toBeUndefined();
  });

  it('should update password', async () => {
    service.isRecoveryMode.set(true);
    const updateRes = await service.updatePassword('NewPass@123');
    expect(updateRes.success).toBe(true);
    expect(authApiMock.updateUser).toHaveBeenCalledWith({
      password: 'NewPass@123',
    });
    expect(service.isRecoveryMode()).toBe(false);
  });

  it('should derive user initials safely from first and last name', () => {
    expect(computeUserInitials('Sakshi Khankar')).toBe('SK');
    expect(computeUserInitials('Viraj Ashok Kale')).toBe('VK');
    expect(computeUserInitials('employee')).toBe('E');
    expect(computeUserInitials('   ')).toBe('U');

    service.currentUser.set(
      mockAuthUser({
        id: 'u-2',
        email: 'sakshik@techvgi.com',
        user_metadata: { full_name: 'Sakshi Khankar' },
      })
    );
    expect(service.userInitials()).toBe('SK');
  });

  it('should validate allowed profile photo MIME types and safe storage paths', () => {
    const svg = new File(['<svg></svg>'], 'bad.svg', { type: 'image/svg+xml' });
    expect(validateProfilePhotoFile(svg).valid).toBe(false);

    const empty = new File([], 'empty.png', { type: 'image/png' });
    expect(validateProfilePhotoFile(empty).valid).toBe(false);

    const png = new File(['abc'], 'spoofed.html', { type: 'image/png' });
    expect(validateProfilePhotoFile(png)).toEqual({
      valid: true,
      extension: 'png',
    });

    expect(
      extractOwnProfilePhotoPath(
        'https://avokbljpldcvsxjelqmn.supabase.co/storage/v1/object/public/profile-photos/u-1/old-photo.jpg',
        'u-1'
      )
    ).toBe('u-1/old-photo.jpg');
    expect(
      extractOwnProfilePhotoPath(
        'https://avokbljpldcvsxjelqmn.supabase.co/storage/v1/object/public/profile-photos/other-user/photo.jpg',
        'u-1'
      )
    ).toBeNull();
    expect(
      extractOwnProfilePhotoPath(
        'https://avokbljpldcvsxjelqmn.supabase.co/storage/v1/object/public/profile-photos/u-1/../secret.jpg',
        'u-1'
      )
    ).toBeNull();
  });

  it('should reject disallowed image types before uploading', async () => {
    service.currentUser.set(mockAuthUser());
    const svg = new File(['<svg></svg>'], 'avatar.svg', { type: 'image/svg+xml' });

    const res = await service.updateProfile('Admin User', svg);

    expect(res.success).toBe(false);
    expect(storageUploadMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('should upload MIME-derived photo extension and delete replaced avatar object', async () => {
    service.currentUser.set(mockAuthUser());
    service.currentProfile.set({
      id: 'u-1',
      fullName: 'Admin User',
      email: 'admin@techvgi.com',
      role: 'SUPER_ADMIN',
      avatarUrl:
        'https://avokbljpldcvsxjelqmn.supabase.co/storage/v1/object/public/profile-photos/u-1/old.jpg',
      createdAt: '2026-12-05T00:00:00Z',
    });
    const png = new File(['bytes'], 'avatar.png', { type: 'image/png' });
    singleMock.mockResolvedValueOnce({
      data: {
        id: 'u-1',
        full_name: 'Admin Updated',
        email: 'admin@techvgi.com',
        role: 'SUPER_ADMIN',
        avatar_url:
          'https://avokbljpldcvsxjelqmn.supabase.co/storage/v1/object/public/profile-photos/u-1/new.png',
        created_at: '2026-12-05T00:00:00Z',
      },
      error: null,
    });

    const res = await service.updateProfile('Admin Updated', png);

    expect(res.success).toBe(true);
    expect(storageUploadMock).toHaveBeenCalledWith(
      expect.stringMatching(/^u-1\/.+\.png$/),
      png,
      expect.objectContaining({ contentType: 'image/png' })
    );
    expect(storageRemoveMock).toHaveBeenCalledWith(['u-1/old.jpg']);
    expect(service.currentProfile()?.fullName).toBe('Admin Updated');
  });

  it('should remove existing profile photo and clear avatar_url when removeAvatar is true', async () => {
    service.currentUser.set(mockAuthUser());
    service.currentProfile.set({
      id: 'u-1',
      fullName: 'Admin User',
      email: 'admin@techvgi.com',
      role: 'SUPER_ADMIN',
      avatarUrl:
        'https://avokbljpldcvsxjelqmn.supabase.co/storage/v1/object/public/profile-photos/u-1/old.jpg',
      createdAt: '2026-12-05T00:00:00Z',
    });

    const res = await service.updateProfile('Admin User', null, {
      removeAvatar: true,
    });

    expect(res.success).toBe(true);
    expect(storageUploadMock).not.toHaveBeenCalled();
    expect(updateMock).toHaveBeenCalledWith({
      full_name: 'Admin User',
      avatar_url: null,
    });
    expect(storageRemoveMock).toHaveBeenCalledWith(['u-1/old.jpg']);
    expect(service.currentProfile()?.avatarUrl).toBeNull();
  });

  it('should fall back gracefully in fetchProfile when avatar_url column is missing', async () => {
    service.currentUser.set(mockAuthUser());
    maybeSingleMock
      .mockResolvedValueOnce({
        data: null,
        error: { code: '42703', message: 'column profiles.avatar_url does not exist' },
      })
      .mockResolvedValueOnce({
        data: {
          id: 'u-1',
          full_name: 'Admin User',
          email: 'admin@techvgi.com',
          role: 'SUPER_ADMIN',
          created_at: '2026-12-05T00:00:00Z',
        },
        error: null,
      });

    const profile = await service.loadProfile('u-1');

    expect(profile?.role).toBe('SUPER_ADMIN');
    expect(profile?.avatarUrl).toBeNull();
  });

  it('should skip duplicate loadProfile when INITIAL_SESSION fires after initialize()', async () => {
    const user = mockAuthUser();
    authApiMock.getSession.mockResolvedValueOnce({
      data: { session: { user } },
      error: null,
    });

    let authCallback: ((event: string, session: { user: User } | null) => void) | undefined;
    authApiMock.onAuthStateChange.mockImplementationOnce(
      (cb: (event: string, session: { user: User } | null) => void) => {
        authCallback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }
    );

    await service.initialize();
    expect(maybeSingleMock).toHaveBeenCalledTimes(1);

    authCallback?.('INITIAL_SESSION', { user });
    await Promise.resolve();

    expect(maybeSingleMock).toHaveBeenCalledTimes(1);
  });
});
