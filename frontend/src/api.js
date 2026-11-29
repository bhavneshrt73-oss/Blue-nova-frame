const json = async (response) => {
  if (!response.ok) {
    let detail = `Request failed (${response.status})`
    try {
      const body = await response.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      /* keep default */
    }
    throw new Error(detail)
  }
  return response.json()
}

const send = (url, method, body) =>
  fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(json)

export const api = {
  listProjects: () => fetch('/api/projects').then(json),
  createProject: (payload) => send('/api/projects', 'POST', payload),
  getProject: (id) => fetch(`/api/projects/${id}`).then(json),
  patchProject: (id, patch) => send(`/api/projects/${id}`, 'PATCH', patch),
  replaceState: (id, state) => send(`/api/projects/${id}/state`, 'PUT', state),

  listAssets: () => fetch('/api/assets').then(json),
  uploadAsset: (file) => {
    const form = new FormData()
    form.append('file', file)
    return fetch('/api/assets', { method: 'POST', body: form }).then(json)
  },
  deleteAsset: (id) => fetch(`/api/assets/${id}`, { method: 'DELETE' }).then(json),

  createClip: (payload) => send('/api/clips', 'POST', payload),
  patchClip: (id, patch) => send(`/api/clips/${id}`, 'PATCH', patch),
  deleteClip: (id) => fetch(`/api/clips/${id}`, { method: 'DELETE' }).then(json),
  splitClip: (id, at) => send(`/api/clips/${id}/split`, 'POST', { at }),
  duplicateClip: (id) => send(`/api/clips/${id}/duplicate`, 'POST'),
  rippleDelete: (id) => send(`/api/clips/${id}/ripple-delete`, 'POST'),
  slipClip: (id, delta) => send(`/api/clips/${id}/slip`, 'POST', { delta }),
  slideClip: (id, delta) => send(`/api/clips/${id}/slide`, 'POST', { delta }),
  reverseClip: (id) => send(`/api/clips/${id}/reverse`, 'POST'),

  createTrack: (projectId, kind) => send(`/api/projects/${projectId}/tracks`, 'POST', { kind }),
  patchTrack: (id, patch) => send(`/api/tracks/${id}`, 'PATCH', patch),
  deleteTrack: (id) => fetch(`/api/tracks/${id}`, { method: 'DELETE' }).then(json),

  createMarker: (projectId, payload) => send(`/api/projects/${projectId}/markers`, 'POST', payload),
  patchMarker: (id, patch) => send(`/api/markers/${id}`, 'PATCH', patch),
  deleteMarker: (id) => fetch(`/api/markers/${id}`, { method: 'DELETE' }).then(json),

  render: (projectId) => send(`/api/projects/${projectId}/render`, 'POST'),
  getRender: (jobId) => fetch(`/api/renders/${jobId}`).then(json),
}
