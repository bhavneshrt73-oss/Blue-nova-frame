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

export const api = {
  listProjects: () => fetch('/api/projects').then(json),
  createProject: (payload) =>
    fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(json),
  getProject: (id) => fetch(`/api/projects/${id}`).then(json),
  patchProject: (id, patch) =>
    fetch(`/api/projects/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).then(json),
  listAssets: () => fetch('/api/assets').then(json),
  uploadAsset: (file) => {
    const form = new FormData()
    form.append('file', file)
    return fetch('/api/assets', { method: 'POST', body: form }).then(json)
  },
  deleteAsset: (id) => fetch(`/api/assets/${id}`, { method: 'DELETE' }).then(json),
  createClip: (payload) =>
    fetch('/api/clips', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(json),
  patchClip: (id, patch) =>
    fetch(`/api/clips/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).then(json),
  deleteClip: (id) => fetch(`/api/clips/${id}`, { method: 'DELETE' }).then(json),
  splitClip: (id, at) =>
    fetch(`/api/clips/${id}/split`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ at }),
    }).then(json),
  createTrack: (projectId, kind) =>
    fetch(`/api/projects/${projectId}/tracks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind }),
    }).then(json),
  deleteTrack: (id) => fetch(`/api/tracks/${id}`, { method: 'DELETE' }).then(json),
  render: (projectId) => fetch(`/api/projects/${projectId}/render`, { method: 'POST' }).then(json),
  getRender: (jobId) => fetch(`/api/renders/${jobId}`).then(json),
}
