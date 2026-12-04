'use strict';

// The toolbar button: POST the pad's id; the server decides if anything needs writing.
exports.postToolbarInit = (hookName, {toolbar}) => {
  toolbar.registerCommand('solidPadSave', async () => {
    const padId = window.pad && window.pad.getPadId ? window.pad.getPadId() : decodeURIComponent(location.pathname.split('/').pop());
    const say = (title, text) => $.gritter.add({title, text, sticky: false, time: 4000});
    try {
      const res = await fetch(`${window.location.origin}${window.location.pathname.replace(/\/p\/.*$/, '')}/ep_solid_snapshot/save/${encodeURIComponent(padId)}`, {
        method: 'POST', credentials: 'same-origin', headers: {'X-Requested-With': 'solid-pad'},
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return say('Not saved', body.error || `error ${res.status}`);
      say(body.written ? 'Saved' : 'Already saved', body.written ? `Revision ${body.revision} is on the collective's pod.` : 'Nothing has changed since the last save.');
    } catch (err) {
      say('Not saved', 'The server could not be reached.');
    }
  });
};
