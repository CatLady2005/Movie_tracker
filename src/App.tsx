import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import './App.css'

type MovieListItem = {
  id: number
  title: string
  poster_path: string | null
  release_date: string
  overview: string
  vote_average: number
}

type MovieDetails = {
  id: number
  title: string
  poster_path: string | null
  release_date: string
  overview: string
  production_countries: Array<{ iso_3166_1: string; name: string }>
}

type CastMember = {
  id: number
  name: string
  character: string
  profile_path: string | null
}

type RatingEntry = {
  value: number
  name: string
  comment: string
  timestamp: string
}

type MovieFeedback = {
  title: string
  posterPath: string | null
  entries: RatingEntry[]
}

type FeedbackStore = Record<string, MovieFeedback>

const API_KEY = import.meta.env.VITE_TMDB_API_KEY as string | undefined
const TMDB_BASE_URL = 'https://api.themoviedb.org/3'
const IMAGE_URL = 'https://image.tmdb.org/t/p/w500'
const FALLBACK_POSTER = 'https://placehold.co/500x750/111420/e7ddcf?text=No+Poster'
const FEEDBACK_KEY = 'movie-tracker-feedback-v1'
const WATCHED_KEY = 'movie-tracker-watched-v1'

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJSON<T>(key: string, value: T) {
  localStorage.setItem(key, JSON.stringify(value))
}

function clampSummary(value: string, max = 300) {
  if (!value) return 'Summary unavailable.'
  return value.length > max ? `${value.slice(0, max - 1)}...` : value
}

function starsLabel(value: number) {
  const full = Math.floor(value)
  const half = value % 1 !== 0
  return `${'★'.repeat(full)}${half ? '½' : ''}${'☆'.repeat(5 - full - (half ? 1 : 0))}`
}

function ratingStats(entries: RatingEntry[]) {
  if (entries.length === 0) return { average: 0, count: 0 }
  const average = entries.reduce((acc, entry) => acc + entry.value, 0) / entries.length
  return { average: Number(average.toFixed(1)), count: entries.length }
}

function formatDate(value: string) {
  if (!value) return 'Unknown date'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Unknown date'
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function App() {
  const [movies, setMovies] = useState<MovieListItem[]>([])
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedMovieId, setSelectedMovieId] = useState<number | null>(null)
  const [selectedDetails, setSelectedDetails] = useState<MovieDetails | null>(null)
  const [selectedCast, setSelectedCast] = useState<CastMember[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [feedback, setFeedback] = useState<FeedbackStore>(() => readJSON(FEEDBACK_KEY, {}))
  const [watched, setWatched] = useState<number[]>(() => readJSON(WATCHED_KEY, []))
  const [inputName, setInputName] = useState('')
  const [inputComment, setInputComment] = useState('')
  const [inputRating, setInputRating] = useState(3.5)
  const [formError, setFormError] = useState('')

  useEffect(() => {
    writeJSON(FEEDBACK_KEY, feedback)
  }, [feedback])

  useEffect(() => {
    writeJSON(WATCHED_KEY, watched)
  }, [watched])

  useEffect(() => {
    if (!API_KEY) return

    const controller = new AbortController()
    const endpoint = searchQuery.trim()
      ? `${TMDB_BASE_URL}/search/movie?api_key=${API_KEY}&language=en-US&query=${encodeURIComponent(searchQuery)}&page=${page}`
      : `${TMDB_BASE_URL}/discover/movie?api_key=${API_KEY}&language=en-US&sort_by=popularity.desc&page=${page}`

    fetch(endpoint, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to fetch movies right now.')
        return response.json() as Promise<{ results: MovieListItem[]; total_pages: number }>
      })
      .then((data) => {
        setMovies(data.results)
        setTotalPages(Math.min(data.total_pages, 500))
      })
      .catch((fetchError: unknown) => {
        if ((fetchError as { name?: string }).name !== 'AbortError') {
          setError('Failed to load movies. Please try again in a moment.')
        }
      })
      .finally(() => setLoading(false))

    return () => controller.abort()
  }, [page, searchQuery])

  useEffect(() => {
    if (!selectedMovieId || !API_KEY) return

    const controller = new AbortController()

    Promise.all([
      fetch(`${TMDB_BASE_URL}/movie/${selectedMovieId}?api_key=${API_KEY}&language=en-US`, {
        signal: controller.signal,
      }).then(async (response) => {
        if (!response.ok) throw new Error('Movie details unavailable.')
        return response.json() as Promise<MovieDetails>
      }),
      fetch(`${TMDB_BASE_URL}/movie/${selectedMovieId}/credits?api_key=${API_KEY}&language=en-US`, {
        signal: controller.signal,
      }).then(async (response) => {
        if (!response.ok) throw new Error('Movie cast unavailable.')
        return response.json() as Promise<{ cast: CastMember[] }>
      }),
    ])
      .then(([details, credits]) => {
        setSelectedDetails(details)
        setSelectedCast(credits.cast.slice(0, 8))
      })
      .catch((fetchError: unknown) => {
        if ((fetchError as { name?: string }).name !== 'AbortError') {
          setError('Could not load full movie details.')
        }
      })
      .finally(() => setDetailLoading(false))

    return () => controller.abort()
  }, [selectedMovieId])

  const moviesById = useMemo(() => {
    return movies.reduce<Record<number, MovieListItem>>((acc, movie) => {
      acc[movie.id] = movie
      return acc
    }, {})
  }, [movies])

  const selectedFeedback = selectedMovieId ? feedback[String(selectedMovieId)] : undefined
  const selectedEntries = selectedFeedback?.entries ?? []
  const selectedStats = ratingStats(selectedEntries)

  const trendingMovies = useMemo(() => {
    const latestTimestamp = Object.values(feedback)
      .flatMap((movie) => movie.entries)
      .reduce((latest, entry) => {
        const time = new Date(entry.timestamp).getTime()
        return Number.isNaN(time) ? latest : Math.max(latest, time)
      }, 0)
    const since = latestTimestamp - 7 * 24 * 60 * 60 * 1000

    return Object.entries(feedback)
      .map(([id, value]) => {
        const recentCount = value.entries.filter((entry) => new Date(entry.timestamp).getTime() >= since).length
        return { id: Number(id), title: value.title, posterPath: value.posterPath, recentCount }
      })
      .filter((movie) => movie.recentCount > 0)
      .sort((a, b) => b.recentCount - a.recentCount)
      .slice(0, 6)
  }, [feedback])

  const topRatedMovies = useMemo(() => {
    return Object.entries(feedback)
      .map(([id, value]) => {
        const stats = ratingStats(value.entries)
        return { id: Number(id), title: value.title, posterPath: value.posterPath, average: stats.average, count: stats.count }
      })
      .filter((movie) => movie.count >= 5)
      .sort((a, b) => b.average - a.average || b.count - a.count)
      .slice(0, 6)
  }, [feedback])

  const watchedCount = watched.length
  const ratedEntries = useMemo(() => Object.values(feedback).flatMap((movie) => movie.entries), [feedback])
  const overallAverage = ratingStats(ratedEntries).average

  function onSelectMovie(movieId: number) {
    if (API_KEY) setDetailLoading(true)
    setError('')
    setSelectedMovieId(movieId)
    setFormError('')
    setInputComment('')
    setInputName('')
    setInputRating(3.5)
  }

  function onToggleWatched(movieId: number) {
    setWatched((current) => (current.includes(movieId) ? current.filter((id) => id !== movieId) : [...current, movieId]))
  }

  function onSubmitFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedMovieId) return

    const cleanComment = inputComment.trim()
    if (cleanComment.length < 3 || cleanComment.length > 500) {
      setFormError('Comment must be between 3 and 500 characters.')
      return
    }

    const movie = moviesById[selectedMovieId] ?? selectedDetails
    if (!movie) {
      setFormError('Movie context was not found. Try reopening details.')
      return
    }

    const entry: RatingEntry = {
      value: inputRating,
      name: inputName.trim() || 'Anonymous',
      comment: cleanComment,
      timestamp: new Date().toISOString(),
    }

    const key = String(selectedMovieId)
    setFeedback((current) => {
      const existing = current[key]
      const payload: MovieFeedback = {
        title: movie.title,
        posterPath: movie.poster_path ?? null,
        entries: [...(existing?.entries ?? []), entry],
      }

      return {
        ...current,
        [key]: payload,
      }
    })

    setInputComment('')
    setInputName('')
    setInputRating(3.5)
    setFormError('')
  }

  function onSubmitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setLoading(true)
    setError('')
    setSearchQuery(searchInput.trim())
    setPage(1)
  }

  function onClearSearch() {
    setLoading(true)
    setError('')
    setSearchInput('')
    setSearchQuery('')
    setPage(1)
  }

  function onPreviousPage() {
    setLoading(true)
    setError('')
    setPage((prev) => Math.max(prev - 1, 1))
  }

  function onNextPage() {
    setLoading(true)
    setError('')
    setPage((prev) => Math.min(prev + 1, totalPages))
  }

  function onCloseDetails() {
    setDetailLoading(false)
    setSelectedMovieId(null)
  }

  return (
    <main className="app-shell">
      <div className="background-glow" aria-hidden="true" />
      <header className="hero">
        <p className="eyebrow">Global movie tracker</p>
        <h1>Explore cinema from every country. Rate it. Discuss it. Track it.</h1>
        <p className="hero-copy">
          Discover from a live TMDB catalog, save watched titles locally, and power community-style charts with ratings and comments.
        </p>
        <div className="hero-metrics">
          <article>
            <span>Catalog scale</span>
            <strong>7,000+ titles</strong>
          </article>
          <article>
            <span>Movies watched</span>
            <strong>{watchedCount}</strong>
          </article>
          <article>
            <span>Community avg</span>
            <strong>{overallAverage ? overallAverage.toFixed(1) : '0.0'}</strong>
          </article>
        </div>
      </header>

      {!API_KEY ? <p className="status error">Missing TMDB API key. Add VITE_TMDB_API_KEY to your .env file.</p> : null}
      {error ? <p className="status error">{error}</p> : null}
      {loading ? <p className="status">Loading movies...</p> : null}

      <section className="rankings">
        <article className="ranking-card">
          <h2>Trending (last 7 days)</h2>
          <ul>
            {trendingMovies.length === 0 ? <li>No ratings yet.</li> : null}
            {trendingMovies.map((movie) => (
              <li key={movie.id}>
                <button type="button" onClick={() => onSelectMovie(movie.id)}>
                  <span>{movie.title}</span>
                  <strong>{movie.recentCount} ratings</strong>
                </button>
              </li>
            ))}
          </ul>
        </article>
        <article className="ranking-card">
          <h2>Top rated (min 5 ratings)</h2>
          <ul>
            {topRatedMovies.length === 0 ? <li>Needs at least 5 ratings per movie.</li> : null}
            {topRatedMovies.map((movie) => (
              <li key={movie.id}>
                <button type="button" onClick={() => onSelectMovie(movie.id)}>
                  <span>{movie.title}</span>
                  <strong>
                    {movie.average.toFixed(1)} ({movie.count})
                  </strong>
                </button>
              </li>
            ))}
          </ul>
        </article>
      </section>

      <section className="browser">
        <div className="browser-heading">
          <div>
            <h2>{searchQuery ? 'Search Results' : 'Browse Movies'}</h2>
            {searchQuery ? <p>Showing matches for "{searchQuery}"</p> : null}
          </div>
          <p>Page {page} of {totalPages}</p>
        </div>
        <form className="search-form" onSubmit={onSubmitSearch}>
          <input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search movies by title"
            aria-label="Search movies by title"
          />
          <button type="submit">Search</button>
          {searchQuery ? (
            <button type="button" onClick={onClearSearch}>
              Clear
            </button>
          ) : null}
        </form>
        {searchQuery && !loading && movies.length === 0 ? <p className="status">No movies found for this search.</p> : null}
        {searchQuery && movies.length > 0 ? <p className="status">Showing {movies.length} results on this page.</p> : null}
        <div className="movie-grid">
          {movies.map((movie) => {
            const stats = ratingStats(feedback[String(movie.id)]?.entries ?? [])
            const isWatched = watched.includes(movie.id)

            return (
              <article className="movie-card" key={movie.id}>
                <button className="card-hitbox" type="button" onClick={() => onSelectMovie(movie.id)} aria-label={`Open ${movie.title} details`}>
                  <img
                    src={movie.poster_path ? `${IMAGE_URL}${movie.poster_path}` : FALLBACK_POSTER}
                    alt={`${movie.title} poster`}
                    loading="lazy"
                  />
                  <div className="movie-content">
                    <h3>{movie.title}</h3>
                    <p>{formatDate(movie.release_date)}</p>
                    <div className="rating-row">
                      <span>TMDB {movie.vote_average.toFixed(1)}</span>
                      <span>Community {stats.count > 0 ? `${stats.average.toFixed(1)} (${stats.count})` : 'No ratings'}</span>
                    </div>
                  </div>
                </button>
                <button className="watched-button" type="button" onClick={() => onToggleWatched(movie.id)}>
                  {isWatched ? 'Watched' : 'Mark watched'}
                </button>
              </article>
            )
          })}
        </div>
        <div className="pager">
          <button type="button" onClick={onPreviousPage} disabled={page <= 1}>
            Previous
          </button>
          <button type="button" onClick={onNextPage} disabled={page >= totalPages}>
            Next
          </button>
        </div>
      </section>

      <section className="details">
        <div className="details-head">
          <h2>Movie details</h2>
          {selectedMovieId ? (
            <button type="button" onClick={onCloseDetails}>
              Close
            </button>
          ) : null}
        </div>

        {!selectedMovieId ? <p className="status">Select a movie to view details and add a rating/comment.</p> : null}

        {selectedMovieId && detailLoading ? <p className="status">Loading details...</p> : null}

        {selectedMovieId && selectedDetails && !detailLoading ? (
          <div className="details-grid">
            <aside className="poster-wrap">
              <img
                src={selectedDetails.poster_path ? `${IMAGE_URL}${selectedDetails.poster_path}` : FALLBACK_POSTER}
                alt={`${selectedDetails.title} poster`}
              />
            </aside>

            <div className="details-body">
              <h3>{selectedDetails.title}</h3>
              <p className="meta">
                {formatDate(selectedDetails.release_date)} ·{' '}
                {selectedDetails.production_countries[0]?.name ?? selectedDetails.production_countries[0]?.iso_3166_1 ?? 'Unknown country'}
              </p>
              <p>{clampSummary(selectedDetails.overview)}</p>

              <div className="community-stats">
                <span>{starsLabel(selectedStats.average || 0)}</span>
                <strong>{selectedStats.count > 0 ? `${selectedStats.average.toFixed(1)} / 5` : 'No community ratings yet'}</strong>
                <small>{selectedStats.count} ratings</small>
              </div>

              <section>
                <h4>Main cast</h4>
                <ul className="cast-grid">
                  {selectedCast.map((member) => (
                    <li key={member.id}>
                      <img
                        src={member.profile_path ? `${IMAGE_URL}${member.profile_path}` : 'https://placehold.co/160x160/1a1f2b/e7ddcf?text=Cast'}
                        alt={member.name}
                        loading="lazy"
                      />
                      <span>{member.name}</span>
                      <small>{member.character}</small>
                    </li>
                  ))}
                </ul>
              </section>

              <section className="feedback-block">
                <h4>Submit rating & comment</h4>
                <form onSubmit={onSubmitFeedback}>
                  <label>
                    Your name (optional)
                    <input value={inputName} onChange={(event) => setInputName(event.target.value)} maxLength={40} />
                  </label>
                  <label>
                    Rating (1 to 5, 0.5 steps)
                    <select value={inputRating} onChange={(event) => setInputRating(Number(event.target.value))}>
                      {[1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].map((value) => (
                        <option key={value} value={value}>
                          {value.toFixed(1)} - {starsLabel(value)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Comment (3-500 chars)
                    <textarea
                      value={inputComment}
                      onChange={(event) => setInputComment(event.target.value)}
                      minLength={3}
                      maxLength={500}
                      required
                    />
                  </label>
                  {formError ? <p className="status error">{formError}</p> : null}
                  <button type="submit">Submit</button>
                </form>
              </section>

              <section className="comment-list">
                <h4>Comments</h4>
                {selectedEntries.length === 0 ? <p className="status">No comments yet.</p> : null}
                {selectedEntries
                  .slice()
                  .reverse()
                  .map((entry) => (
                    <article key={entry.timestamp}>
                      <div>
                        <strong>{entry.name}</strong>
                        <span>{starsLabel(entry.value)}</span>
                      </div>
                      <p>{entry.comment}</p>
                      <small>{formatDate(entry.timestamp)}</small>
                    </article>
                  ))}
              </section>
            </div>
          </div>
        ) : null}
      </section>
    </main>
  )
}

export default App
