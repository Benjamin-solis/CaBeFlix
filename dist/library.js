(() => {
  const modal = document.querySelector('#add-dialog');
  const input = document.querySelector('#add-search-input');
  const status = document.querySelector('#catalog-search-status');
  const resultsEl = document.querySelector('#catalog-search-results');
  const form = document.querySelector('#tracking-form');
  const tokenInput = document.querySelector('#tmdb-key-input');
  const libraryKey = 'cabeflix-library-v1';
  const tokenKey = 'cabeflix-tmdb-session-token';
  const rememberedTokenKey = 'cabeflix-tmdb-remembered-token-v1';
  const apiRoot = 'https://api.themoviedb.org/3';
  const imageRoot = 'https://image.tmdb.org/t/p/w500';
  const escapeHTML = (value = '') => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  let library = readLibrary();
  let searchTimer;
  let requestController;
  let resultItems = [];
  let selectedTitle = null;
  let editingId = null;
  let recommendationRun = 0;
  const recommendationGenreNames = new Map();
  let trendingKind = 'all';
  let trendingProvider = '';
  let trendingItems = [];
  let providersLoaded = false;

  function readLibrary() {
    try {
      const value = JSON.parse(localStorage.getItem(libraryKey) || '[]');
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  function persistLibrary() {
    localStorage.setItem(libraryKey, JSON.stringify(library));
    render();
    window.CaBeFlixSync?.persist(library);
    refreshRecommendations();
  }

  function tmdbToken() {
    return sessionStorage.getItem(tokenKey) || localStorage.getItem(rememberedTokenKey) || '';
  }

  function forgetInvalidToken() {
    sessionStorage.removeItem(tokenKey);
    localStorage.removeItem(rememberedTokenKey);
  }

  async function tmdb(path, params = {}, signal) {
    const query = { language: 'es-CL', ...params };
    let proxyUnavailable = false;
    try {
      const accessToken = await window.CaBeFlixSync?.getAccessToken?.();
      const proxyUrl = new URL(`/api/tmdb${path}`, window.location.origin);
      for (const [key, value] of Object.entries(query)) proxyUrl.searchParams.set(key, value);
      const headers = { accept: 'application/json' };
      if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
      const proxied = await fetch(proxyUrl, { headers, signal });
      if (proxied.headers.get('x-cabeflix-proxy') === '1') {
        if (proxied.status === 401) throw new Error('auth-required');
        if (proxied.status === 503) throw new Error('proxy-unavailable');
        if (!proxied.ok) throw new Error(`tmdb-${proxied.status}`);
        return proxied.json();
      }
      proxyUnavailable = true;
    } catch (error) {
      if (error.name === 'AbortError' || error.message === 'auth-required' || error.message.startsWith('tmdb-')) throw error;
      proxyUnavailable = true;
    }

    const token = tmdbToken();
    if (!token) throw new Error(proxyUnavailable ? 'proxy-unavailable' : 'missing-token');
    const url = new URL(`${apiRoot}${path}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const response = await fetch(url, { headers: { accept: 'application/json', Authorization: `Bearer ${token}` }, signal });
    if (response.status === 401) throw new Error('token-invalid');
    if (!response.ok) throw new Error(`tmdb-${response.status}`);
    return response.json();
  }

  function setStatus(message, tone = '') {
    status.textContent = message;
    status.className = `catalog-search-status${tone ? ` ${tone}` : ''}`;
  }

  function posterPath(path) {
    if (!path) return '';
    if (path.startsWith('http')) return path;
    return `${imageRoot}/${path.replace(/^\/+/, '')}`;
  }

  function titleKind(item) {
    if (item.media_type === 'movie') return 'Película';
    const anime = item.original_language === 'ja' && (item.genre_ids || []).includes(16);
    return anime ? 'Anime' : 'Serie';
  }

  function displayName(item) {
    return item.title || item.name || item.original_title || item.original_name || 'Sin título';
  }

  function displayYear(item) {
    return (item.release_date || item.first_air_date || '').slice(0, 4) || 'Año desconocido';
  }

  function renderResults(items, source = 'tmdb') {
    resultItems = items;
    resultsEl.innerHTML = items.map((item, index) => {
      const poster = item.imageUrl || posterPath(item.poster_path);
      const image = poster
        ? `<img src="${escapeHTML(poster)}" alt="" loading="lazy">`
        : '<span class="search-result-poster" aria-hidden="true"></span>';
      return `<button class="search-result" type="button" data-result-index="${index}" data-result-source="${source}">
        ${image}<span><h3>${escapeHTML(displayName(item))}</h3>
        <p>${escapeHTML(item.overview || 'Sinopsis no disponible.')}</p>
        <span class="search-result-meta">${escapeHTML(titleKind(item))} · ${escapeHTML(displayYear(item))}</span></span>
        <span class="search-result-arrow" aria-hidden="true">›</span></button>`;
    }).join('');
  }

  function searchSamples(query) {
    const normalized = query.toLocaleLowerCase('es');
    const matches = titles.filter(item => `${item.name} ${item.year} ${item.genre}`.toLocaleLowerCase('es').includes(normalized)).map(item => ({
      ...item,
      media_type: item.kind === 'Película' ? 'movie' : 'tv',
      title: item.kind === 'Película' ? item.name : undefined,
      name: item.kind === 'Película' ? undefined : item.name,
      release_date: item.kind === 'Película' ? String(item.year) : undefined,
      first_air_date: item.kind !== 'Película' ? String(item.year) : undefined,
      poster_path: item.image.startsWith('http') ? '' : `/${item.image}`,
      imageUrl: item.image.startsWith('http') ? item.image : '',
      genre_ids: item.kind === 'Anime' ? [16] : [],
      original_language: item.kind === 'Anime' ? 'ja' : 'en',
      _sample: true,
    }));
    renderResults(matches, 'sample');
    if (matches.length) {
      setStatus('Mostrando ejemplos. Conecta TMDB arriba para buscar el catálogo completo.', '');
    } else {
      setStatus('Ese título no está en los ejemplos. Conecta TMDB para buscar películas, series y anime reales.');
    }
  }

  async function searchCatalog(query) {
    const clean = query.trim();
    if (clean.length < 2) {
      resultsEl.replaceChildren();
      resultItems = [];
      setStatus('Escribe al menos 2 letras para buscar.');
      return;
    }
    if (!tmdbToken() && !window.CaBeFlixSync?.userId) {
      searchSamples(clean);
      return;
    }
    requestController?.abort();
    requestController = new AbortController();
    setStatus('Buscando en películas, series y anime…');
    resultsEl.replaceChildren();
    try {
      const response = await tmdb('/search/multi', { query: clean, include_adult: 'false', page: '1' }, requestController.signal);
      const items = (response.results || []).filter(item => item.media_type === 'movie' || item.media_type === 'tv');
      renderResults(items);
      setStatus(items.length ? `${response.total_results.toLocaleString('es-CL')} resultados en TMDB.` : 'No encontramos títulos con ese nombre. Prueba el título original.', items.length ? 'success' : '');
    } catch (error) {
      if (error.name === 'AbortError') return;
      if (error.message === 'token-invalid') {
        forgetInvalidToken();
        document.querySelector('#tmdb-setup').open = true;
        setStatus('El token no fue aceptado por TMDB. Revísalo e intenta conectar de nuevo.', 'error');
      } else if (error.message === 'auth-required') {
        setStatus('Tu sesión de CaBeFlix venció. Inicia sesión otra vez para usar el catálogo compartido.', 'error');
      } else if (error.message === 'proxy-unavailable') {
        setStatus('El proxy compartido aún no está configurado. Puedes conectar un token local mientras tanto.', 'error');
      } else {
        setStatus('No pudimos conectar con TMDB ahora. Revisa tu conexión e inténtalo otra vez.', 'error');
      }
      resultsEl.replaceChildren();
    }
  }

  function openAddDialog() {
    editingId = null;
    selectedTitle = null;
    form.hidden = true;
    resultsEl.hidden = false;
    document.querySelector('#add-dialog-title').textContent = 'Añadir un título';
    document.querySelector('#add-dialog-subtitle').textContent = 'Busca una película, serie o anime y registra dónde vas.';
    input.value = '';
    tokenInput.value = '';
    if (tmdbToken() || window.CaBeFlixSync?.userId) {
      setStatus('Escribe al menos 2 letras para buscar en TMDB.', 'success');
    } else {
      setStatus('Inicia sesión para usar el catálogo compartido de TMDB, o conecta un token local por ahora.');
    }
    resultsEl.replaceChildren();
    modal.showModal();
    requestAnimationFrame(() => input.focus());
  }

  function closeAddDialog() {
    modal.close();
    requestController?.abort();
  }

  function normalizeSelected(item, mediaType, details) {
    const isMovie = mediaType === 'movie';
    const isAnime = !isMovie && item.original_language === 'ja' && (item.genre_ids || []).includes(16);
    const seasons = (details.seasons || []).filter(season => season.season_number > 0 && season.episode_count > 0);
    return {
      id: `${mediaType}:${item.id}`,
      tmdbId: item.id,
      mediaType,
      kind: isMovie ? 'Película' : isAnime ? 'Anime' : 'Serie',
      name: displayName(item),
      year: Number(displayYear(item)) || null,
      image: item.poster_path || '',
      description: details.overview || item.overview || '',
      genres: (details.genres || []).map(genre => genre.name),
      externalRating: Number(details.vote_average || item.vote_average || 0),
      totalEpisodes: Number(details.number_of_episodes || seasons.reduce((total, season) => total + season.episode_count, 0)),
      seasons: seasons.map(season => ({ season: season.season_number, episodes: season.episode_count, name: season.name })),
      detailsSource: 'TMDB',
      isSample: Boolean(item._sample),
    };
  }

  async function chooseResult(index, source) {
    const item = resultItems[index];
    if (!item) return;
    const button = resultsEl.querySelector(`[data-result-index="${index}"]`);
    if (button) button.disabled = true;
    setStatus('Cargando ficha y temporadas…');
    try {
      const mediaType = item.media_type;
      const details = item._sample ? {
        overview: item.description,
        vote_average: Number(item.rating) || 0,
        genres: [{ name: item.genre }],
        number_of_episodes: item.kind === 'Película' ? 0 : 12,
        seasons: item.kind === 'Película' ? [] : [{ season_number: 1, episode_count: 12, name: 'Temporada 1' }],
      } : await tmdb(`/${mediaType}/${item.id}`, { append_to_response: mediaType === 'tv' ? 'content_ratings' : 'release_dates' });
      selectedTitle = normalizeSelected(item, mediaType, details);
      selectedTitle.image = item._sample ? item.image : item.poster_path || details.poster_path || '';
      if (item._sample && item.image.startsWith('http')) selectedTitle.imageUrl = item.image;
      const existing = library.find(entry => entry.id === selectedTitle.id);
      if (existing) editingId = existing.id;
      showTrackingForm(existing);
    } catch (error) {
      if (error.message === 'token-invalid') {
        forgetInvalidToken();
        document.querySelector('#tmdb-setup').open = true;
        setStatus('El token venció o no es válido. Conéctalo nuevamente.', 'error');
      } else if (error.message === 'auth-required') {
        setStatus('Tu sesión de CaBeFlix venció. Inicia sesión otra vez para usar el catálogo compartido.', 'error');
      } else {
        setStatus('No pudimos cargar el detalle de este título. Inténtalo otra vez.', 'error');
      }
      if (button) button.disabled = false;
    }
  }

  function showTrackingForm(existing = null) {
    const poster = selectedTitle.imageUrl || posterPath(selectedTitle.image);
    document.querySelector('#selected-title-preview').innerHTML = `${poster ? `<img src="${escapeHTML(poster)}" alt="">` : '<span class="selected-title-fallback"></span>'}<span><h3>${escapeHTML(selectedTitle.name)}</h3><p>${escapeHTML(selectedTitle.kind)} · ${escapeHTML(selectedTitle.year || 'Año desconocido')} · ${escapeHTML(selectedTitle.genres.join(' · ') || 'Género no disponible')}</p><p>${escapeHTML(selectedTitle.description)}</p></span>`;
    document.querySelector('#tracking-status').value = existing?.status || 'Para ver';
    document.querySelector('#tracking-platform').value = existing?.platform || '';
    document.querySelector('#tracking-rating').value = existing?.personalRating || '';
    const episodeFields = document.querySelector('#episode-fields');
    const seasonSelect = document.querySelector('#tracking-season');
    const episodeInput = document.querySelector('#tracking-episode');
    if (selectedTitle.mediaType === 'tv') {
      episodeFields.hidden = false;
      seasonSelect.innerHTML = selectedTitle.seasons.map(season => `<option value="${season.season}">${escapeHTML(season.name || `Temporada ${season.season}`)} · ${season.episodes} episodios</option>`).join('');
      seasonSelect.value = String(existing?.currentSeason || selectedTitle.seasons[0]?.season || 1);
      updateEpisodeControl(existing?.currentEpisode || 1);
    } else {
      episodeFields.hidden = true;
      seasonSelect.replaceChildren();
      episodeInput.value = 1;
    }
    document.querySelector('#add-dialog-title').textContent = existing ? 'Actualizar progreso' : 'Registrar título';
    document.querySelector('#add-dialog-subtitle').textContent = selectedTitle.mediaType === 'movie'
      ? 'Guarda el estado y tu nota personal.'
      : 'Marca temporada y episodio para retomar justo donde vas.';
    resultsEl.hidden = true;
    form.hidden = false;
    setStatus('');
    modal.scrollTop = 0;
  }

  function updateEpisodeControl(preferred = null) {
    const season = selectedTitle?.seasons.find(item => item.season === Number(document.querySelector('#tracking-season').value));
    const episode = document.querySelector('#tracking-episode');
    const total = season?.episodes || 1;
    episode.max = total;
    episode.value = Math.min(Math.max(Number(preferred || episode.value || 1), 1), total);
    const statusValue = document.querySelector('#tracking-status').value;
    const watched = watchedEpisodeCount(selectedTitle, Number(document.querySelector('#tracking-season').value), Number(episode.value), statusValue);
    document.querySelector('#episode-progress-note').textContent = `${statusValue === 'Para ver' ? 'Aún no has marcado episodios' : `Llevas ${watched} de ${selectedTitle.totalEpisodes || '—'} episodios vistos`} · Temporada ${document.querySelector('#tracking-season').value}: ${episode.value}/${total}.`;
  }

  function watchedEpisodeCount(entry, currentSeason, currentEpisode, statusValue = entry.status) {
    if (statusValue === 'Para ver') return 0;
    if (statusValue === 'Terminada') return entry.totalEpisodes || entry.seasons.reduce((sum, season) => sum + season.episodes, 0);
    return entry.seasons.reduce((sum, season) => sum + (season.season < currentSeason ? season.episodes : season.season === currentSeason ? Math.min(currentEpisode, season.episodes) : 0), 0);
  }

  function saveTrackedTitle(event) {
    event.preventDefault();
    if (!selectedTitle) return;
    const statusValue = document.querySelector('#tracking-status').value;
    const currentSeason = Number(document.querySelector('#tracking-season').value || 0);
    const currentEpisode = Number(document.querySelector('#tracking-episode').value || 1);
    const existing = library.find(entry => entry.id === selectedTitle.id);
    const record = {
      ...selectedTitle,
      status: statusValue,
      platform: document.querySelector('#tracking-platform').value.trim(),
      personalRating: document.querySelector('#tracking-rating').value ? Number(document.querySelector('#tracking-rating').value) : null,
      currentSeason,
      currentEpisode,
      isSample: Boolean(selectedTitle.isSample),
      addedAt: existing?.addedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    library = existing ? library.map(entry => entry.id === record.id ? record : entry) : [record, ...library];
    persistLibrary();
    closeAddDialog();
    toast(existing ? 'Progreso actualizado ✨' : 'Añadido a su biblioteca ✨');
  }

  function trackedMatches(entry) {
    const query = search.value.trim().toLocaleLowerCase('es');
    const genre = genreFilter.value;
    const platform = platformFilter.value;
    const year = yearFilter.value;
    const progress = personalProgressFor(entry);
    if (!progress) return false;
    return (activeView !== 'mi-lista' || true)
      && (activeType === 'all' || entry.kind === activeType)
      && (activeStatus === 'all' || progress.status === activeStatus)
      && (genre === 'all' || entry.genres.includes(genre))
      && (platform === 'all' || entry.platform === platform)
      && (year === 'all' || String(entry.year) === year)
      && (!query || `${entry.name} ${entry.kind} ${entry.genres.join(' ')} ${entry.platform} ${entry.year}`.toLocaleLowerCase('es').includes(query));
  }

  function personalProgressFor(entry) {
    const userId = window.CaBeFlixSync?.userId;
    return Array.isArray(entry.memberProgress)
      ? entry.memberProgress.find(member => member.userId === userId)
      : entry;
  }

  function cardMarkup(entry) {
    const poster = entry.imageUrl || posterPath(entry.image);
    const rating = entry.personalRating || entry.externalRating;
    const watched = watchedEpisodeCount(entry, entry.currentSeason || 1, entry.currentEpisode || 1);
    const progressText = entry.mediaType === 'tv'
      ? `T${entry.currentSeason || 1} · E${entry.currentEpisode || 1} · ${watched}/${entry.totalEpisodes || '—'} vistos`
      : entry.status === 'Terminada' ? '✓ Vista' : entry.status === 'Viendo' ? '◉ Viendo' : '＋ Para ver';
    const progressBar = entry.mediaType === 'tv' && entry.totalEpisodes
      ? `<span class="tracked-progress"><i style="width:${Math.min(100, Math.round(watched / entry.totalEpisodes * 100))}%"></i></span>`
      : '';
    const partnerUpdates = (entry.memberProgress || []).filter(member => member.userId !== window.CaBeFlixSync?.userId);
    const partnerLine = partnerUpdates.map(member => `${member.displayName}: ${member.status}${entry.mediaType === 'tv' ? ` · T${member.currentSeason || 1} E${member.currentEpisode || 1}` : ''}${member.personalRating ? ` · ★ ${Number(member.personalRating).toFixed(1)}` : ''}`).join(' · ');
    return `<article class="media-card tracked-media-card" data-tracked-id="${escapeHTML(entry.id)}" tabindex="0" aria-label="${escapeHTML(entry.name)}, ${escapeHTML(entry.year || '')}">
      <div class="poster">${poster ? `<img loading="lazy" src="${escapeHTML(poster)}" alt="Portada de ${escapeHTML(entry.name)}" onerror="this.style.display='none';this.parentElement.classList.add('poster-fallback')">` : ''}<span class="poster-fade"></span><span class="poster-badge">${escapeHTML(entry.kind)}</span><button class="save-button saved" data-remove-tracked="${escapeHTML(entry.id)}" aria-label="Quitar ${escapeHTML(entry.name)} de mi lista">✓</button>${entry.platform ? `<span class="poster-provider"><i class="provider-logo other"></i>${escapeHTML(entry.platform)}</span>` : ''}<span class="poster-rating">★ ${rating ? Number(rating).toFixed(1) : '—'}</span></div>
      <div class="card-meta"><span class="meta-kind">${escapeHTML(entry.kind)}</span><span class="meta-dot">·</span><span>${escapeHTML(entry.year || '—')}</span>${entry.genres[0] ? `<span class="meta-dot">·</span><span>${escapeHTML(entry.genres[0])}</span>` : ''}</div><h3 class="card-title">${escapeHTML(entry.name)}</h3><div class="card-subtitle">${escapeHTML(entry.status)}${entry.mediaType === 'tv' ? ` · ${escapeHTML(progressText)}` : ''}</div>${partnerLine ? `<div class="shared-progress-note">${escapeHTML(partnerLine)}</div>` : ''}${progressBar}</article>`;
  }

  function renderContinueWatching() {
    const host = document.querySelector('#continue-list');
    const ongoing = library.map(entry => {
      const progress = personalProgressFor(entry);
      return { entry, progress };
    }).filter(({ entry, progress }) => entry.mediaType === 'tv' && progress?.status === 'Viendo')
      .sort((a, b) => new Date(b.progress.updatedAt || 0) - new Date(a.progress.updatedAt || 0));
    if (!ongoing.length) {
      host.innerHTML = '<p class="community-empty">Las series que marques como «Viendo» aparecerán aquí.</p>';
      return;
    }
    host.innerHTML = ongoing.map(({ entry, progress }) => {
      const watched = watchedEpisodeCount(entry, progress.currentSeason || 1, progress.currentEpisode || 1, progress.status);
      const total = Number(entry.totalEpisodes || 0);
      const percent = total ? Math.min(100, Math.round(watched / total * 100)) : 0;
      const poster = entry.imageUrl || posterPath(entry.image);
      return `<button type="button" class="continue-card tracked-continue-card" data-continue-id="${escapeHTML(entry.id)}">
        <span class="continue-poster">${poster ? `<img src="${escapeHTML(poster)}" alt="">` : ''}<span class="poster-shade"></span><span class="episode-chip">T${Number(progress.currentSeason || 1)} · E${Number(progress.currentEpisode || 1)}</span><span class="play-button" aria-hidden="true">▶</span></span>
        <span class="continue-info"><span class="continue-meta">${escapeHTML(progress.platform || entry.platform || 'SERIE')} <span class="meta-sep">·</span> ${escapeHTML(entry.kind || 'SERIE').toUpperCase()}</span><strong>${escapeHTML(entry.name)}</strong><span class="continue-caption">Temporada ${Number(progress.currentSeason || 1)} · Episodio ${Number(progress.currentEpisode || 1)}</span><span class="progress-track"><i style="width:${percent}%"></i></span><span class="progress-label"><span>${total ? `${watched} de ${total} episodios` : 'Progreso guardado'}</span><strong>${total ? `${percent}%` : ''}</strong></span></span>
      </button>`;
    }).join('');
  }

  function recommendationStatus(message) {
    document.querySelector('#recommendations-status').textContent = message;
  }

  function trendStatus(message) {
    document.querySelector('#trending-status').textContent = message;
  }

  function renderProviderFilters(providers) {
    const host = document.querySelector('#trend-providers');
    const keep = ['Netflix', 'Disney Plus', 'Max', 'Amazon Prime Video', 'Crunchyroll', 'Apple TV Plus'];
    const selected = keep.map(name => providers.find(provider => provider.provider_name.toLowerCase() === name.toLowerCase())).filter(Boolean);
    host.innerHTML = '<button class="' + (!trendingProvider ? 'active' : '') + '" data-trend-provider="">Todas las plataformas</button>' + selected.map(provider => '<button class="' + (String(provider.provider_id) === trendingProvider ? 'active' : '') + '" data-trend-provider="' + provider.provider_id + '">' + escapeHTML(provider.provider_name) + '</button>').join('');
  }

  function renderTrending(items) {
    trendingItems = items;
    const target = document.querySelector('#trending-grid');
    target.innerHTML = items.slice(0, 12).map((item, index) => {
      const mediaType = item.media_type || (item.title ? 'movie' : 'tv');
      const name = displayName(item);
      const poster = posterPath(item.poster_path);
      return '<button type="button" class="trend-card" data-trending-index="' + index + '" aria-label="Buscar ' + escapeHTML(name) + '"><span class="trend-poster">' + (poster ? '<img loading="lazy" src="' + escapeHTML(poster) + '" alt="Portada de ' + escapeHTML(name) + '">' : '<span>✦</span>') + '<b>#' + (index + 1) + '</b></span><span class="trend-card-copy"><strong>' + escapeHTML(name) + '</strong><small>' + (mediaType === 'movie' ? 'Película' : titleKind(item)) + ' · ★ ' + Number(item.vote_average || 0).toFixed(1) + '</small></span></button>';
    }).join('');
  }

  async function loadTrending() {
    trendStatus('Buscando las tendencias actuales en Chile…');
    try {
      if (!providersLoaded) {
        const [movies, shows] = await Promise.all([
          tmdb('/watch/providers/movie', { watch_region: 'CL' }),
          tmdb('/watch/providers/tv', { watch_region: 'CL' }),
        ]);
        const unique = new Map();
        [...(movies.results || []), ...(shows.results || [])].forEach(provider => unique.set(provider.provider_id, provider));
        renderProviderFilters([...unique.values()]);
        providersLoaded = true;
      }
      let items;
      if (trendingProvider) {
        const types = trendingKind === 'all' ? ['movie', 'tv'] : [trendingKind];
        const results = await Promise.all(types.map(type => tmdb('/discover/' + type, {
          watch_region: 'CL', with_watch_providers: trendingProvider, sort_by: 'popularity.desc', page: 1,
        })));
        items = results.flatMap((result, index) => (result.results || []).map(item => ({ ...item, media_type: types[index] })));
        items.sort((a, b) => Number(b.popularity || 0) - Number(a.popularity || 0));
      } else {
        const result = await tmdb('/trending/all/week', { page: 1 });
        items = (result.results || []).filter(item => item.media_type === 'movie' || item.media_type === 'tv');
        if (trendingKind !== 'all') items = items.filter(item => item.media_type === trendingKind);
      }
      renderTrending(items);
      trendStatus(items.length ? (trendingProvider ? 'Lo más popular en esa plataforma en Chile.' : 'Tendencias de la semana · catálogo global de TMDB.') : 'No encontramos títulos para ese filtro. Prueba otra plataforma.');
    } catch (error) {
      trendStatus(error.message === 'auth-required' ? 'Inicia sesión para cargar las tendencias.' : error.message === 'proxy-unavailable' ? 'El catálogo compartido todavía no está disponible.' : 'No pudimos cargar las tendencias ahora. Inténtalo otra vez.');
    }
  }

  document.querySelector('#refresh-trending').addEventListener('click', loadTrending);
  document.querySelector('#trend-tabs').addEventListener('click', event => {
    const button = event.target.closest('[data-trend-kind]');
    if (!button) return;
    trendingKind = button.dataset.trendKind;
    document.querySelectorAll('[data-trend-kind]').forEach(item => item.classList.toggle('active', item === button));
    loadTrending();
  });
  document.querySelector('#trend-providers').addEventListener('click', event => {
    const button = event.target.closest('[data-trend-provider]');
    if (!button) return;
    trendingProvider = button.dataset.trendProvider;
    document.querySelectorAll('[data-trend-provider]').forEach(item => item.classList.toggle('active', item === button));
    loadTrending();
  });
  document.querySelector('#trending-grid').addEventListener('click', event => {
    const button = event.target.closest('[data-trending-index]');
    const item = trendingItems[Number(button?.dataset.trendingIndex)];
    if (item) window.CaBeFlixLibrary?.openSearch?.(displayName(item));
  });

  async function genreNames(mediaType) {
    if (!recommendationGenreNames.has(mediaType)) {
      const data = await tmdb(`/genre/${mediaType}/list`);
      recommendationGenreNames.set(mediaType, new Map((data.genres || []).map(genre => [genre.id, genre.name])));
    }
    return recommendationGenreNames.get(mediaType);
  }

  function recommendationCard(item) {
    const poster = posterPath(item.poster_path);
    const reason = item._recommendationReason || 'Similar a tus gustos';
    const kind = titleKind(item);
    const year = displayYear(item);
    return `<article class="recommendation-card"><button class="recommendation-poster" type="button" data-recommendation-index="${item._recommendationIndex}" aria-label="Ver ${escapeHTML(displayName(item))}">${poster ? `<img loading="lazy" src="${escapeHTML(poster)}" alt="Portada de ${escapeHTML(displayName(item))}">` : '<span class="recommendation-poster-fallback">✦</span>'}<span class="recommendation-rating">TMDB ★ ${Number(item.vote_average || 0).toFixed(1)}</span></button><div class="recommendation-copy"><span class="recommendation-meta">${escapeHTML(kind)} · ${escapeHTML(year)}</span><h3>${escapeHTML(displayName(item))}</h3><p class="recommendation-reason">✳ ${escapeHTML(reason)}</p><button class="recommendation-add" type="button" data-recommendation-index="${item._recommendationIndex}">＋ Añadir a mi lista</button></div></article>`;
  }

  async function refreshRecommendations() {
    const run = ++recommendationRun;
    const target = document.querySelector('#recommendations-grid');
    const rated = library.filter(entry => !entry.isSample && entry.tmdbId && Number.isFinite(Number(entry.personalRating)) && entry.personalRating !== null);
    const liked = rated.filter(entry => Number(entry.personalRating) >= 7).sort((a, b) => Number(b.personalRating) - Number(a.personalRating)).slice(0, 3);
    const disliked = rated.filter(entry => Number(entry.personalRating) <= 4).sort((a, b) => Number(a.personalRating) - Number(b.personalRating)).slice(0, 3);
    target.replaceChildren();
    if (!liked.length && !disliked.length) {
      recommendationStatus('Pon una nota personal a algunos títulos y aquí aparecerán sugerencias hechas para ti. Las notas 7–10 cuentan como gustos; 1–4 ayudan a evitar recomendaciones parecidas.');
      return;
    }
    if (!tmdbToken() && !window.CaBeFlixSync?.userId) {
      recommendationStatus('Inicia sesión en CaBeFlix para usar el catálogo compartido de TMDB.');
      return;
    }
    if (!liked.length) {
      recommendationStatus('Ya tomamos en cuenta tus notas bajas. Cuando califiques una película o serie con 7 o más, podremos buscarte títulos parecidos.');
      return;
    }
    recommendationStatus('Buscando historias parecidas a tus favoritas y filtrando las cercanas a tus notas bajas…');
    try {
      const seeds = [...liked, ...disliked];
      const results = await Promise.all(seeds.map(async seed => {
        const data = await tmdb(`/${seed.mediaType}/${seed.tmdbId}/recommendations`, { page: 1 });
        return { seed, items: data.results || [] };
      }));
      const genreMaps = await Promise.all(['movie', 'tv'].map(async type => [type, await genreNames(type)]));
      if (run !== recommendationRun) return;
      const maps = new Map(genreMaps);
      const excluded = new Set(library.map(entry => String(entry.tmdbId ? `${entry.mediaType}:${entry.tmdbId}` : entry.id)));
      const scores = new Map();
      for (const { seed, items } of results) {
        for (const item of items) {
          const mediaType = item.media_type || seed.mediaType;
          if (!['movie', 'tv'].includes(mediaType)) continue;
          const id = `${mediaType}:${item.id}`;
          if (excluded.has(id) || !item.poster_path) continue;
          const candidateGenres = (item.genre_ids || []).map(id => maps.get(mediaType)?.get(id)).filter(Boolean);
          const overlap = candidateGenres.filter(genre => (seed.genres || []).includes(genre));
          const value = scores.get(id) || { ...item, media_type: mediaType, score: 0, reasons: [], dislikedGenres: new Set() };
          if (Number(seed.personalRating) >= 7) {
            value.score += 3 + Math.min(Number(seed.personalRating), 10) / 10 + overlap.length * 0.8;
            value.reasons.push({ name: seed.name, rating: Number(seed.personalRating), overlap });
          } else {
            value.score -= 3 + Math.min(3, overlap.length) * 1.25;
            overlap.forEach(genre => value.dislikedGenres.add(genre));
          }
          scores.set(id, value);
        }
      }
      const recommendations = [...scores.values()].filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 8);
      recommendations.forEach((item, index) => {
        item._recommendationIndex = index;
        const bestReason = item.reasons.sort((a, b) => (b.overlap.length * 2 + b.rating / 10) - (a.overlap.length * 2 + a.rating / 10))[0];
        item._recommendationReason = bestReason
          ? bestReason.overlap.length ? `Te gustó ${bestReason.name} (${bestReason.rating}/10) · ${bestReason.overlap.slice(0, 2).join(', ')}` : `Parecida a ${bestReason.name} (${bestReason.rating}/10)`
          : 'Similar a tus títulos mejor valorados';
      });
      target._items = recommendations;
      target.innerHTML = recommendations.map(recommendationCard).join('');
      recommendationStatus(recommendations.length
        ? `Basado en ${liked.length} título${liked.length === 1 ? '' : 's'} que calificaste alto${disliked.length ? ` y ${disliked.length} con nota baja` : ''}. Las notas 5–6 no inclinan el resultado.`
        : 'Todavía no encontramos coincidencias. Califica más títulos y vuelve a intentarlo.');
    } catch (error) {
      if (run !== recommendationRun) return;
      recommendationStatus(error.message === 'token-invalid'
        ? 'El token de TMDB venció. Vuelve a conectarlo desde “＋ Añadir título”.'
        : error.message === 'proxy-unavailable'
          ? 'El proxy compartido de TMDB todavía no está configurado en Cloudflare.'
        : 'No pudimos cargar las sugerencias ahora. Puedes intentarlo de nuevo en un momento.');
    }
  }

  document.querySelector('#refresh-recommendations').addEventListener('click', refreshRecommendations);
  document.querySelector('#recommendations-grid').addEventListener('click', event => {
    const button = event.target.closest('[data-recommendation-index]');
    if (!button) return;
    const item = document.querySelector('#recommendations-grid')._items?.[Number(button.dataset.recommendationIndex)];
    if (!item) return;
    openAddDialog();
    renderResults([item]);
    setStatus('Elige este título para revisar sus detalles y añadirlo.');
    chooseResult(0, 'tmdb');
  });

  function updateFilters() {
    const allEntries = [...titles, ...library];
    const sync = (select, values) => {
      const selected = select.value;
      const first = select.options[0].outerHTML;
      select.innerHTML = first + [...new Set(values.filter(Boolean).map(String))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })).map(value => `<option value="${escapeHTML(value)}">${escapeHTML(value)}</option>`).join('');
      select.value = [...select.options].some(option => option.value === selected) ? selected : 'all';
    };
    sync(genreFilter, allEntries.flatMap(entry => entry.genres || (entry.genre ? [entry.genre] : [])));
    sync(platformFilter, allEntries.map(entry => entry.platform));
    sync(yearFilter, allEntries.map(entry => entry.year));
  }

  const baseRender = window.render;
  window.render = function renderWithLibrary() {
    updateFilters();
    baseRender();
    const matches = library.filter(trackedMatches);
    if (matches.length) grid.insertAdjacentHTML('beforeend', matches.map(cardMarkup).join(''));
    grid.hidden = grid.childElementCount === 0;
    empty.hidden = !grid.hidden;
    const personalCount = library.filter(entry => personalProgressFor(entry)).length;
    document.querySelector('#list-count').textContent = saved.size + personalCount;
    const allFilter = document.querySelector('#type-filters [data-type="all"] span');
    if (allFilter) allFilter.textContent = titles.length + library.length;
    const heroCount = document.querySelector('.hero-foot strong');
    if (heroCount) heroCount.textContent = `${saved.size + personalCount} títulos`;
    renderContinueWatching();
  };

  function trackedDetail(entry) {
    const poster = entry.imageUrl || posterPath(entry.image);
    const episodeLabel = entry.mediaType === 'tv' ? `<span>T${entry.currentSeason || 1} · E${entry.currentEpisode || 1} · ${watchedEpisodeCount(entry, entry.currentSeason || 1, entry.currentEpisode || 1)}/${entry.totalEpisodes || '—'} episodios vistos</span>` : '';
    const partnerProgress = (entry.memberProgress || []).filter(member => member.userId !== window.CaBeFlixSync?.userId).map(member => `<span>${escapeHTML(member.displayName)}: ${escapeHTML(member.status)}${entry.mediaType === 'tv' ? ` · T${member.currentSeason || 1} E${member.currentEpisode || 1}` : ''}${member.personalRating ? ` · ★ ${Number(member.personalRating).toFixed(1)}` : ''}</span>`).join('');
    document.querySelector('#dialog-content').innerHTML = `<div class="dialog-cover">${poster ? `<img src="${escapeHTML(poster)}" alt="">` : ''}</div><div class="dialog-body"><div class="section-kicker">${escapeHTML(entry.kind.toUpperCase())} · ${escapeHTML(entry.year || '—')} · TMDB</div><h2>${escapeHTML(entry.name)}</h2><div class="dialog-tags"><span>${escapeHTML(entry.genres.join(' · ') || 'Sin género')}</span><span>TMDB ★ ${Number(entry.externalRating || 0).toFixed(1)}</span><span>${entry.personalRating ? `Tu nota ★ ${Number(entry.personalRating).toFixed(1)}` : 'Sin nota personal'}</span><span>${escapeHTML(entry.status)}</span>${episodeLabel}${partnerProgress}</div><p>${escapeHTML(entry.description)}</p><button class="button button-primary" data-edit-tracked="${escapeHTML(entry.id)}">✎ Editar progreso</button></div>`;
    document.querySelector('#detail-dialog').showModal();
  }

  function editTracked(id) {
    const existing = library.find(entry => entry.id === id);
    if (!existing) return;
    selectedTitle = existing;
    editingId = existing.id;
    document.querySelector('#detail-dialog').close();
    modal.showModal();
    showTrackingForm(existing);
  }

  document.querySelector('#open-add-dialog').addEventListener('click', openAddDialog);
  document.querySelector('.add-close').addEventListener('click', closeAddDialog);
  modal.addEventListener('click', event => { if (event.target === modal) closeAddDialog(); });
  input.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => searchCatalog(input.value), 320);
  });
  input.addEventListener('keydown', event => { if (event.key === 'Escape') closeAddDialog(); });
  document.querySelector('#save-tmdb-key').addEventListener('click', async () => {
    const token = tokenInput.value.trim();
    if (!token) return setStatus('Pega tu API Read Access Token de TMDB para conectarlo.', 'error');
    sessionStorage.setItem(tokenKey, token);
    if (document.querySelector('#remember-tmdb-token').checked) {
      localStorage.setItem(rememberedTokenKey, token);
    } else {
      localStorage.removeItem(rememberedTokenKey);
    }
    setStatus('Verificando token…');
    try {
      await tmdb('/configuration');
      tokenInput.value = '';
      document.querySelector('#tmdb-setup').open = false;
      setStatus('TMDB conectado en este navegador. El proxy compartido permitirá usarlo desde cualquier dispositivo.', 'success');
      refreshRecommendations();
      if (input.value.trim().length >= 2) searchCatalog(input.value);
    } catch {
      forgetInvalidToken();
      setStatus('TMDB no aceptó ese token. Revisa que sea el API Read Access Token.', 'error');
    }
  });
  resultsEl.addEventListener('click', event => {
    const button = event.target.closest('[data-result-index]');
    if (button) chooseResult(Number(button.dataset.resultIndex), button.dataset.resultSource);
  });
  document.querySelector('#back-to-results').addEventListener('click', () => {
    form.hidden = true;
    resultsEl.hidden = false;
    document.querySelector('#add-dialog-title').textContent = 'Añadir un título';
    document.querySelector('#add-dialog-subtitle').textContent = 'Busca una película, serie o anime y registra dónde vas.';
    setStatus('Elige un resultado para registrar tu progreso.');
  });
  document.querySelector('#tracking-season').addEventListener('change', () => updateEpisodeControl(1));
  document.querySelector('#tracking-episode').addEventListener('input', () => updateEpisodeControl());
  document.querySelector('#tracking-status').addEventListener('change', () => updateEpisodeControl());
  form.addEventListener('submit', saveTrackedTitle);

  window.CaBeFlixLibrary = {
    loadTrending,
    render: () => window.render(),
    openSearch(query = '') {
      openAddDialog();
      input.value = query;
      if (query) searchCatalog(query);
    },
  };

  document.querySelector('#continue-list').addEventListener('click', event => {
    const card = event.target.closest('[data-continue-id]');
    const entry = library.find(item => item.id === card?.dataset.continueId);
    if (entry) trackedDetail(entry);
  });

  window.CaBeFlixSync?.attach({
    read: () => library,
    replace(entries) {
      library = entries;
      localStorage.setItem(libraryKey, JSON.stringify(library));
      render();
      refreshRecommendations();
    },
  });

  grid.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-tracked]');
    if (remove) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const id = remove.dataset.removeTracked;
      if (confirm('¿Quitar este título y su progreso de tu lista?')) {
        library = library.filter(entry => entry.id !== id);
        persistLibrary();
        toast('Título quitado de tu lista');
      }
      return;
    }
    const card = event.target.closest('[data-tracked-id]');
    if (card) {
      event.preventDefault();
      event.stopImmediatePropagation();
      trackedDetail(library.find(entry => entry.id === card.dataset.trackedId));
    }
  }, true);
  grid.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-tracked-id]')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      trackedDetail(library.find(entry => entry.id === event.target.dataset.trackedId));
    }
  }, true);
  document.querySelector('#detail-dialog').addEventListener('click', event => {
    const button = event.target.closest('[data-edit-tracked]');
    if (button) editTracked(button.dataset.editTracked);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && modal.open) closeAddDialog();
  });

  window.render();
  refreshRecommendations();
})();
