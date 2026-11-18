(() => {
  const configKey = 'cabeflix-supabase-public-config-v1';
  const migrationPrefix = 'cabeflix-sync-migrated-v1';
  const accountDialog = document.querySelector('#account-dialog');
  const syncSetup = document.querySelector('#sync-setup');
  const authSection = document.querySelector('#sync-auth-section');
  const userSection = document.querySelector('#sync-user-section');
  const householdSetup = document.querySelector('#sync-household-setup');
  const householdActive = document.querySelector('#sync-household-active');
  const syncStatus = document.querySelector('#sync-status');
  const authForm = document.querySelector('#sync-auth-form');
  const passwordUpdateForm = document.querySelector('#sync-password-update-form');
  const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

  let config = readConfig();
  let configLoading = true;
  let hostedConfigLoaded = false;
  let client = null;
  let currentUser = null;
  let currentHousehold = null;
  let currentMembers = [];
  let adapter = null;
  let authMode = 'signin';
  let passwordRecoveryPending = new URLSearchParams(window.location.search).get('password-recovery') === '1';
  let busy = false;
  let refreshing = false;

  function readConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(configKey) || 'null');
      if (saved?.url && saved?.publishableKey) return saved;
    } catch { /* keep the checked-in blank configuration */ }
    return window.CABEFLIX_SUPABASE_PUBLIC_CONFIG || { url: '', publishableKey: '' };
  }

  function setStatus(message, tone = '') {
    syncStatus.textContent = message;
    syncStatus.className = `sync-status${tone ? ` ${tone}` : ''}`;
  }

  function render() {
    const configured = Boolean(config.url && config.publishableKey && client);
    syncSetup.hidden = configured || configLoading;
    authSection.hidden = !configured || Boolean(currentUser) || passwordRecoveryPending;
    userSection.hidden = !configured || !currentUser || passwordRecoveryPending;
    document.querySelector('#sync-password-update-section').hidden = !configured || !passwordRecoveryPending;
    householdSetup.hidden = Boolean(currentHousehold);
    householdActive.hidden = !currentHousehold;
    document.querySelector('#sync-name-wrap').hidden = authMode !== 'signup';
    document.querySelector('#sync-password-wrap').hidden = authMode === 'recovery';
    document.querySelector('#sync-password').required = authMode !== 'recovery';
    document.querySelector('#sync-auth-forgot').hidden = authMode !== 'signin';
    const resetConfigButton = document.querySelector('#sync-reset-config');
    resetConfigButton.hidden = hostedConfigLoaded;
    resetConfigButton.style.display = hostedConfigLoaded ? 'none' : '';
    document.querySelector('#sync-password').autocomplete = authMode === 'signup' ? 'new-password' : 'current-password';
    document.querySelector('#auth-heading').textContent = authMode === 'signup' ? 'Crea tu cuenta' : authMode === 'recovery' ? 'Recupera tu contraseña' : 'Entra a CaBeFlix';
    document.querySelector('#sync-auth-submit').textContent = authMode === 'signup' ? 'Crear cuenta' : authMode === 'recovery' ? 'Enviar enlace de recuperación' : 'Iniciar sesión';
    document.querySelector('#sync-auth-toggle').textContent = authMode === 'signup' ? '¿Ya tienes cuenta? Iniciar sesión' : authMode === 'recovery' ? 'Volver a iniciar sesión' : '¿Primera vez? Crear una cuenta';
    document.querySelector('#sync-user-label').textContent = currentUser?.email || '';
    const profileName = currentUser?.user_metadata?.display_name || currentUser?.email?.split('@')[0] || 'Benja';
    document.querySelector('#profile-button .profile-name').textContent = profileName;
    document.querySelector('#profile-button .avatar').textContent = profileName.slice(0, 1).toLocaleUpperCase('es');
    document.querySelector('.local-save-note').textContent = currentHousehold
      ? 'Tu progreso se guarda en la biblioteca compartida.'
      : 'Por ahora, tu lista se guarda solo en este navegador.';
    if (currentHousehold) {
      document.querySelector('#sync-household-title').textContent = currentHousehold.name;
      document.querySelector('#sync-invite-code').textContent = currentHousehold.invite_code;
    }
  }

  function open() {
    render();
    if (!accountDialog.open) accountDialog.showModal();
  }

  function attach(value) {
    adapter = value;
    if (client && currentUser) void refreshHousehold();
  }

  function initClient() {
    if (!config.url || !config.publishableKey) {
      client = null;
      currentUser = null;
      currentHousehold = null;
      currentMembers = [];
      setStatus('Modo local activo. Conecta Supabase para crear cuentas y compartir la biblioteca.');
      render();
      dispatchSnapshot();
      return;
    }
    if (!window.supabase?.createClient) {
      client = null;
      setStatus('No se pudo cargar el cliente de Supabase. Revisa tu conexión y vuelve a abrir CaBeFlix.', 'error');
      render();
      return;
    }
    client = window.supabase.createClient(config.url, config.publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    client.auth.onAuthStateChange((event, session) => {
      currentUser = session?.user || null;
      if (event === 'PASSWORD_RECOVERY') {
        passwordRecoveryPending = true;
        setStatus('Enlace verificado. Elige una contraseña nueva.', 'success');
      } else if (!currentUser) currentHousehold = null;
      render();
      dispatchSnapshot();
      if (currentUser && !passwordRecoveryPending) queueMicrotask(() => void refreshHousehold());
      else if (!currentUser) setStatus('Sesión cerrada. Tu copia local sigue disponible en este navegador.');
    });
    setStatus('Proyecto conectado. Inicia sesión o crea una cuenta.');
    render();
    client.auth.getSession().then(({ data, error }) => {
      if (error) throw error;
      currentUser = data.session?.user || null;
      render();
      dispatchSnapshot();
      if (currentUser && !passwordRecoveryPending) return refreshHousehold();
    }).catch(error => setStatus(friendlyError(error), 'error'));
  }

  async function loadHostedConfig() {
    try {
      const response = await fetch('/api/config', { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) return;
      const hostedConfig = await response.json();
      if (hostedConfig?.url && hostedConfig?.publishableKey) {
        config = { url: hostedConfig.url, publishableKey: hostedConfig.publishableKey };
        hostedConfigLoaded = true;
      }
    } catch { /* local preview can use the manual configuration form */ }
  }

  function friendlyError(error) {
    const message = String(error?.message || '');
    if (/invalid login credentials/i.test(message)) return 'Correo o contraseña incorrectos.';
    if (/email not confirmed/i.test(message)) return 'Confirma tu correo desde el mensaje que te envió Supabase y vuelve a iniciar sesión.';
    if (/relation .* does not exist|could not find the table/i.test(message)) return 'Falta ejecutar supabase/schema.sql en el SQL Editor del proyecto.';
    if (/invalid api key|apikey/i.test(message)) return 'La clave publicable no fue aceptada. Revisa URL y clave del proyecto.';
    return message || 'No se pudo completar la acción. Revisa la conexión e inténtalo otra vez.';
  }

  function isSampleEntry(entry) {
    if (entry.isSample) return true;
    const numericId = Number(entry.tmdbId);
    return Number.isInteger(numericId) && numericId > 0 && numericId <= 12
      && Array.isArray(titles)
      && titles.some(sample => Number(sample.id) === numericId && sample.name === entry.name);
  }

  function isSyncableEntry(entry) {
    return !isSampleEntry(entry) && Number.isInteger(Number(entry.tmdbId))
      && Number(entry.tmdbId) > 0 && ['movie', 'tv'].includes(entry.mediaType);
  }

  async function ensureProfile() {
    const displayName = currentUser.user_metadata?.display_name || currentUser.email?.split('@')[0] || 'Usuario';
    const { error } = await client.from('profiles').upsert({
      id: currentUser.id,
      display_name: displayName,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;
  }

  async function refreshHousehold() {
    if (!client || !currentUser || refreshing) return;
    refreshing = true;
    try {
      await ensureProfile();
      const { data: membership, error: membershipError } = await client
        .from('household_members').select('household_id, role')
        .eq('user_id', currentUser.id).maybeSingle();
      if (membershipError) throw membershipError;
      if (!membership) {
        currentHousehold = null;
        currentMembers = [];
        render();
        setStatus('Cuenta lista. Crea una biblioteca o ingresa un código de invitación.');
        dispatchSnapshot();
        return;
      }
      const { data: household, error: householdError } = await client
        .from('households').select('id, name, invite_code')
        .eq('id', membership.household_id).single();
      if (householdError) throw householdError;
      currentHousehold = household;
      render();
      await migrateLocalLibraryOnce();
      await pullSharedLibrary();
      await renderMembers();
    } catch (error) {
      setStatus(friendlyError(error), 'error');
    } finally {
      refreshing = false;
    }
  }

  async function migrateLocalLibraryOnce() {
    if (!adapter || !currentUser || !currentHousehold) return;
    const flag = `${migrationPrefix}:${currentUser.id}:${currentHousehold.id}`;
    if (localStorage.getItem(flag)) return;
    const entries = adapter.read();
    const syncableCount = entries.filter(isSyncableEntry).length;
    if (syncableCount) await pushEntries(entries);
    localStorage.setItem(flag, new Date().toISOString());
    setStatus(syncableCount
      ? `Copiamos tus ${syncableCount} títulos locales a la biblioteca compartida.`
      : 'Biblioteca compartida conectada.');
  }

  async function pullSharedLibrary() {
    if (!adapter || !currentUser || !currentHousehold) return;
    const { data: items, error: itemsError } = await client.from('library_items')
      .select('*').eq('household_id', currentHousehold.id).order('created_at', { ascending: false });
    if (itemsError) throw itemsError;
    const { data: progress, error: progressError } = await client.from('member_progress')
      .select('item_id,user_id,status,platform,personal_rating,current_season,current_episode,updated_at,profiles:profiles!member_progress_user_id_fkey(display_name)')
      .eq('household_id', currentHousehold.id);
    if (progressError) throw progressError;
    const byItem = new Map();
    for (const row of progress || []) {
      if (!byItem.has(row.item_id)) byItem.set(row.item_id, []);
      byItem.get(row.item_id).push({
        userId: row.user_id,
        displayName: row.profiles?.display_name || 'Integrante',
        status: row.status,
        platform: row.platform || '',
        personalRating: row.personal_rating == null ? null : Number(row.personal_rating),
        currentSeason: Number(row.current_season || 0),
        currentEpisode: Number(row.current_episode || 1),
        updatedAt: row.updated_at,
      });
    }
    const remoteEntries = (items || []).map(item => {
      const memberProgress = byItem.get(item.id) || [];
      const own = memberProgress.find(entry => entry.userId === currentUser.id);
      const seasons = Array.isArray(item.seasons) ? item.seasons : [];
      return {
        id: `${item.media_type}:${item.tmdb_id}`,
        tmdbId: Number(item.tmdb_id),
        mediaType: item.media_type,
        kind: item.kind,
        name: item.name,
        year: item.year == null ? null : Number(item.year),
        image: item.poster_path || '',
        description: item.description || '',
        genres: Array.isArray(item.genres) ? item.genres : [],
        externalRating: Number(item.external_rating || 0),
        totalEpisodes: Number(item.total_episodes || 0),
        seasons,
        detailsSource: 'TMDB',
        isSample: false,
        status: own?.status || 'Para ver',
        platform: own?.platform || '',
        personalRating: own?.personalRating ?? null,
        currentSeason: own?.currentSeason || seasons[0]?.season || 0,
        currentEpisode: own?.currentEpisode || 1,
        addedAt: item.created_at,
        updatedAt: own?.updatedAt || item.created_at,
        memberProgress,
      };
    });
    const remoteIds = new Set(remoteEntries.map(entry => entry.id));
    const localExamples = adapter.read().filter(isSampleEntry).filter(entry => !remoteIds.has(entry.id));
    const entries = [...remoteEntries, ...localExamples];
    adapter.replace(entries);
    setStatus(`Sincronizado: ${entries.length} títulos en ${currentHousehold.name}.`, 'success');
  }

  async function pushEntries(entries) {
    if (!client || !currentUser || !currentHousehold || !adapter) return;
    await ensureProfile();
    const syncableEntries = entries.filter(isSyncableEntry);
    const { data: remoteItems, error: remoteError } = await client.from('library_items')
      .select('id,tmdb_id,media_type').eq('household_id', currentHousehold.id);
    if (remoteError) throw remoteError;
    const { data: ownRows, error: ownError } = await client.from('member_progress')
      .select('item_id').eq('household_id', currentHousehold.id).eq('user_id', currentUser.id);
    if (ownError) throw ownError;
    const localKeys = new Set(syncableEntries.map(entry => `${entry.mediaType}:${entry.tmdbId}`));
    for (const row of ownRows || []) {
      const item = (remoteItems || []).find(candidate => candidate.id === row.item_id);
      if (item && !localKeys.has(`${item.media_type}:${item.tmdb_id}`)) {
        const { error } = await client.rpc('remove_household_item', { p_item_id: row.item_id });
        if (error) throw error;
      }
    }
    for (const entry of syncableEntries) {
      const itemPayload = {
        household_id: currentHousehold.id,
        tmdb_id: Number(entry.tmdbId),
        media_type: entry.mediaType,
        kind: entry.kind,
        name: entry.name,
        year: entry.year || null,
        poster_path: entry.image || null,
        description: entry.description || '',
        genres: entry.genres || [],
        external_rating: Number(entry.externalRating || 0),
        total_episodes: Number(entry.totalEpisodes || 0),
        seasons: entry.seasons || [],
        added_by: currentUser.id,
      };
      const { data: savedItem, error: itemError } = await client.from('library_items')
        .upsert(itemPayload, { onConflict: 'household_id,tmdb_id,media_type' }).select('id').single();
      if (itemError) throw itemError;
      const progressPayload = {
        item_id: savedItem.id,
        household_id: currentHousehold.id,
        user_id: currentUser.id,
        status: entry.status || 'Para ver',
        platform: entry.platform || '',
        personal_rating: entry.personalRating ?? null,
        current_season: Number(entry.currentSeason || 0),
        current_episode: Number(entry.currentEpisode || 1),
        updated_at: entry.updatedAt || new Date().toISOString(),
      };
      const { error: progressError } = await client.from('member_progress')
        .upsert(progressPayload, { onConflict: 'item_id,user_id' });
      if (progressError) throw progressError;
    }
    await pullSharedLibrary();
    await renderMembers();
  }

  async function renderMembers() {
    if (!currentHousehold || !currentUser) return;
    const host = document.querySelector('#sync-members');
    host.replaceChildren();
    const { data: memberships, error } = await client.from('household_members')
      .select('user_id, role').eq('household_id', currentHousehold.id);
    if (error) throw error;
    const ids = (memberships || []).map(row => row.user_id);
    const { data: profiles, error: profilesError } = await client.from('profiles')
      .select('id,display_name').in('id', ids);
    if (profilesError) throw profilesError;
    currentMembers = (profiles || []).map(row => ({ id: row.id, displayName: row.display_name || 'Integrante' }));
    for (const row of profiles || []) {
      const member = document.createElement('span');
      member.className = 'sync-member-chip';
      member.textContent = `${row.display_name}${row.id === currentUser.id ? ' (tú)' : ''}`;
      host.append(member);
    }
    dispatchSnapshot();
  }

  function dispatchSnapshot() {
    window.dispatchEvent(new CustomEvent('cabeflix:sync-updated', { detail: getSnapshot() }));
  }

  function getSnapshot() {
    return {
      user: currentUser ? {
        id: currentUser.id,
        email: currentUser.email || '',
        displayName: currentUser.user_metadata?.display_name || currentUser.email?.split('@')[0] || 'Usuario',
      } : null,
      household: currentHousehold,
      members: currentMembers,
      entries: adapter?.read?.() || [],
    };
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    if (busy || !client) return;
    busy = true;
    const submit = document.querySelector('#sync-auth-submit');
    submit.disabled = true;
    setStatus(authMode === 'signup' ? 'Creando cuenta…' : 'Iniciando sesión…');
    try {
      const email = document.querySelector('#sync-email').value.trim();
      let result;
      if (authMode === 'recovery') {
        const redirectOrigin = window.location.hostname.endsWith('.cabeflix.pages.dev')
          ? 'https://cabeflix.pages.dev'
          : window.location.origin;
        const { error } = await client.auth.resetPasswordForEmail(email, {
          redirectTo: `${redirectOrigin}/?password-recovery=1`,
        });
        if (error) throw error;
        setStatus('Si existe una cuenta con ese correo, te enviaremos un enlace para cambiar la contraseña.', 'success');
      } else if (authMode === 'signup') {
        const password = document.querySelector('#sync-password').value;
        const displayName = document.querySelector('#sync-display-name').value.trim();
        result = await client.auth.signUp({ email, password, options: { data: { display_name: displayName } } });
        if (result.error) throw result.error;
        if (!result.data.session) setStatus('Cuenta creada. Revisa el correo de confirmación y luego inicia sesión.');
        else setStatus('Cuenta creada.');
      } else {
        const password = document.querySelector('#sync-password').value;
        result = await client.auth.signInWithPassword({ email, password });
        if (result.error) throw result.error;
        currentUser = result.data.user;
        await refreshHousehold();
      }
    } catch (error) {
      setStatus(friendlyError(error), 'error');
    } finally {
      busy = false;
      submit.disabled = false;
    }
  }

  async function handlePasswordUpdate(event) {
    event.preventDefault();
    if (busy || !client || !passwordRecoveryPending) return;
    const password = document.querySelector('#sync-new-password').value;
    const confirmation = document.querySelector('#sync-confirm-password').value;
    if (password.length < 8) return setStatus('La contraseña debe tener al menos 8 caracteres.', 'error');
    if (password !== confirmation) return setStatus('Las contraseñas no coinciden.', 'error');
    busy = true;
    const submit = document.querySelector('#sync-password-update-submit');
    submit.disabled = true;
    setStatus('Guardando tu nueva contraseña…');
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;
      passwordRecoveryPending = false;
      const url = new URL(window.location.href);
      url.searchParams.delete('password-recovery');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      authMode = 'signin';
      passwordUpdateForm.reset();
      render();
      setStatus('Contraseña actualizada. Tu cuenta está lista.', 'success');
      if (currentUser) await refreshHousehold();
    } catch (error) {
      setStatus(friendlyError(error), 'error');
    } finally {
      busy = false;
      submit.disabled = false;
    }
  }

  async function createHousehold(event) {
    event.preventDefault();
    if (!client || !currentUser || busy) return;
    busy = true;
    setStatus('Creando la biblioteca compartida…');
    try {
      const name = document.querySelector('#sync-household-name').value.trim();
      const { error } = await client.rpc('create_household', { p_name: name });
      if (error) throw error;
      await refreshHousehold();
    } catch (error) {
      setStatus(friendlyError(error), 'error');
    } finally { busy = false; }
  }

  async function joinHousehold(event) {
    event.preventDefault();
    if (!client || !currentUser || busy) return;
    busy = true;
    setStatus('Uniéndote a la biblioteca…');
    try {
      const code = document.querySelector('#sync-invite-input').value.trim();
      const { error } = await client.rpc('join_household', { p_invite_code: code });
      if (error) throw error;
      await refreshHousehold();
    } catch (error) {
      setStatus(friendlyError(error), 'error');
    } finally { busy = false; }
  }

  document.querySelector('.account-close').addEventListener('click', () => accountDialog.close());
  accountDialog.addEventListener('click', event => { if (event.target === accountDialog) accountDialog.close(); });
  document.querySelector('#sync-config-form').addEventListener('submit', event => {
    event.preventDefault();
    const url = document.querySelector('#sync-project-url').value.trim().replace(/\/$/, '');
    const publishableKey = document.querySelector('#sync-publishable-key').value.trim();
    try {
      if (new URL(url).protocol !== 'https:') throw new Error('La URL debe comenzar con https://.');
    } catch (error) {
      setStatus(error.message || 'La URL del proyecto no es válida.', 'error');
      return;
    }
    if (!publishableKey) return setStatus('Pega la clave publicable del proyecto.', 'error');
    config = { url, publishableKey };
    localStorage.setItem(configKey, JSON.stringify(config));
    document.querySelector('#sync-publishable-key').value = '';
    initClient();
  });
  document.querySelector('#sync-auth-toggle').addEventListener('click', () => {
    authMode = authMode === 'signup' || authMode === 'recovery' ? 'signin' : 'signup';
    document.querySelector('#sync-password').value = '';
    render();
  });
  document.querySelector('#sync-auth-forgot').addEventListener('click', () => {
    authMode = 'recovery';
    document.querySelector('#sync-password').value = '';
    render();
    document.querySelector('#sync-email').focus();
  });
  authForm.addEventListener('submit', handleAuthSubmit);
  passwordUpdateForm.addEventListener('submit', handlePasswordUpdate);
  document.querySelector('#sync-password-update-cancel').addEventListener('click', () => {
    passwordRecoveryPending = false;
    authMode = 'signin';
    passwordUpdateForm.reset();
    const url = new URL(window.location.href);
    url.searchParams.delete('password-recovery');
    window.history.replaceState({}, '', url);
    render();
    setStatus('Puedes iniciar sesión con tu contraseña actual.');
  });
  document.querySelector('#sync-create-household').addEventListener('submit', createHousehold);
  document.querySelector('#sync-join-household').addEventListener('submit', joinHousehold);
  document.querySelector('#sync-signout').addEventListener('click', async () => {
    const { error } = await client.auth.signOut();
    if (error) setStatus(friendlyError(error), 'error');
  });
  document.querySelector('#sync-copy-code').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(currentHousehold.invite_code);
      setStatus('Código copiado. Envíalo solo a quien quieras invitar.', 'success');
    } catch { setStatus('No pude copiarlo; puedes seleccionar el código y copiarlo manualmente.', 'error'); }
  });
  document.querySelector('#sync-refresh').addEventListener('click', () => void refreshHousehold());
  document.querySelector('#sync-reset-config').addEventListener('click', async () => {
    if (client && currentUser) {
      const { error } = await client.auth.signOut();
      if (error) return setStatus(friendlyError(error), 'error');
    }
    localStorage.removeItem(configKey);
    config = { url: '', publishableKey: '' };
    client = null;
    currentUser = null;
    currentHousehold = null;
    setStatus('Modo local activo. La sincronización está desconectada.');
    render();
  });
  window.addEventListener('focus', () => {
    if (client && currentUser && currentHousehold) void refreshHousehold();
  });

  window.CaBeFlixSync = {
    open,
    attach,
    getSnapshot: async () => getSnapshot(),
    async updateDisplayName(displayName) {
      if (!client || !currentUser) throw new Error('Inicia sesión para editar tu perfil.');
      const cleanName = String(displayName || '').trim().slice(0, 40);
      if (cleanName.length < 2) throw new Error('Escribe un nombre de al menos 2 caracteres.');
      const { data, error } = await client.auth.updateUser({ data: { display_name: cleanName } });
      if (error) throw error;
      currentUser = data.user || { ...currentUser, user_metadata: { ...currentUser.user_metadata, display_name: cleanName } };
      const { error: profileError } = await client.from('profiles').upsert({ id: currentUser.id, display_name: cleanName, updated_at: new Date().toISOString() });
      if (profileError) throw profileError;
      dispatchSnapshot();
      setStatus('Nombre de perfil actualizado.', 'success');
    },
    async signOut() {
      if (!client) return;
      const { error } = await client.auth.signOut();
      if (error) throw error;
      currentMembers = [];
      dispatchSnapshot();
    },
    async getAccessToken() {
      if (!client) return '';
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      return data.session?.access_token || '';
    },
    persist(entries) {
      if (client && currentUser && currentHousehold) {
        void pushEntries(entries).catch(error => setStatus(`No pudimos guardar la sincronización: ${friendlyError(error)}`, 'error'));
      }
    },
    get userId() { return currentUser?.id || null; },
  };

  setStatus('Conectando CaBeFlix…');
  render();
  loadHostedConfig().finally(() => {
    configLoading = false;
    initClient();
  });
})();
