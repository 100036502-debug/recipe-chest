// Mock undici for testing purposes
const { URL } = require('url');

module.exports = {
  defaultFetch: async (input, init) => {
    const url = new URL(input.toString());
    const path = url.pathname;
    
    // Special mock responses:
    if (input.toString().includes('/unsplash/demo/') && init.method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: () => Promise.resolve({
          id: '1234',
          urls: {small: 'https://photos.example.com/image1234.jpg'}
        }),

        text: () => Promise.resolve(JSON.stringify({
          id: '1234',
          urls: {small: 'https://photos.example.com/image1234.jpg'}
        }))
      }}
    } else if(path.includes('/api/aoon/photos') && init.method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: () => Promise.resolve([
          {id: 'photo1', url: 'https://photos.example.com/photo1.jpg'},
          {id: 'photo2', url: 'https://photos.example.com/photo2.jpg'}
        ]),
        text: () => Promise.resolve(JSON.stringify([
          {id: 'photo1', url: 'https://photos.example.com/photo1.jpg'},
          {id: 'photo2', url: 'https://photos.example.com/photo2.jpg'}
        ]))
      }}
    } else if(path.includes('/testapi/failing')) {
      return {
        ok: false,
        status: 404
      }}

    // Default response
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      json: () => Promise.resolve({}),
      text: () => Promise.resolve('default response')
    }
  },
  FetchError: class FetchError extends Error {
    constructor(message) {
      super(message);
      this.name = 'FetchError';
    }
  },
  isPrivate: () => false
};
