/*
  Unit tests for src/lib/thumbnail-resolver.js.
*/

import path from 'path'

import { assert } from 'chai'
import sinon from 'sinon'

import { ERROR_CODES } from '../../../src/lib/errors.js'
import ThumbnailResolver, {
  bundledIconNameFor,
  safeStem
} from '../../../src/lib/thumbnail-resolver.js'

describe('#thumbnail-resolver.js', () => {
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#bundledIconNameFor and #safeStem', () => {
    it('should map known non-image extensions and default unknown ones', () => {
      assert.equal(bundledIconNameFor('/a/file.pdf'), 'pdf.png')
      assert.equal(bundledIconNameFor('/a/file.ZIP'), 'archive.png')
      assert.equal(bundledIconNameFor('/a/file.mp4'), 'video.png')
      assert.equal(bundledIconNameFor('/a/file.mp3'), 'audio.png')
      assert.equal(bundledIconNameFor('/a/readme.md'), 'markdown.png')
      assert.equal(bundledIconNameFor('/a/notes.txt'), 'document.png')
      assert.equal(bundledIconNameFor('/a/data.bin'), 'default.png')
      assert.equal(bundledIconNameFor(), 'default.png')
    })

    it('should sanitize asset stems', () => {
      assert.equal(safeStem('/art/my art!.png'), 'my-art')
      assert.equal(safeStem('/art/!!!.png'), 'asset')
      assert.equal(safeStem('/art/noext'), 'noext')
      assert.equal(safeStem(), 'asset')
    })
  })

  describe('#resolve', () => {
    it('should prefer explicit thumbnail when provided and existing', async () => {
      const fakeFs = { existsSync: sandbox.stub().returns(true), mkdirSync: sandbox.stub(), rmSync: sandbox.stub() }
      const uut = new ThumbnailResolver({ fs: fakeFs })

      const res = await uut.resolve({
        assetPath: '/art/one.png',
        explicitThumbnail: '/art/thumb.png'
      })

      assert.deepEqual(res, {
        filePath: '/art/thumb.png',
        displayLabel: '/art/thumb.png',
        source: 'explicit',
        isTemp: false,
        tempDir: null
      })
    })

    it('should throw ERR_FILE_NOT_FOUND when explicit thumbnail does not exist', async () => {
      const fakeFs = { existsSync: sandbox.stub().returns(false) }
      const uut = new ThumbnailResolver({ fs: fakeFs })

      try {
        await uut.resolve({ assetPath: '/art/one.png', explicitThumbnail: '/missing.png' })
        assert.fail('expected throw')
      } catch (err) {
        assert.equal(err.code, ERROR_CODES.ERR_FILE_NOT_FOUND)
      }
    })

    it('should return dry-run placeholder for raster image without creating temp files', async () => {
      const fakeFs = { mkdirSync: sandbox.stub() }
      const fakeSharp = sandbox.stub()
      const uut = new ThumbnailResolver({ fs: fakeFs, sharp: fakeSharp })

      const res = await uut.resolve({ assetPath: '/art/photo.jpg', dryRun: true })

      assert.deepEqual(res, {
        filePath: null,
        displayLabel: '[auto: 512x512 png]',
        source: 'generated-image',
        isTemp: false,
        tempDir: null
      })
      sinon.assert.notCalled(fakeFs.mkdirSync)
      sinon.assert.notCalled(fakeSharp)
    })

    it('should resize raster images to 512x512 PNG via sharp and mark isTemp true', async () => {
      const fakeFs = { mkdirSync: sandbox.stub(), rmSync: sandbox.stub() }
      const fakeOs = { tmpdir: () => '/tmp-test' }
      const toFile = sandbox.stub().resolves()
      const png = sandbox.stub().returns({ toFile })
      const resize = sandbox.stub().returns({ png })
      const rotate = sandbox.stub().returns({ resize })
      const fakeSharp = sandbox.stub().returns({ rotate })

      const uut = new ThumbnailResolver({
        fs: fakeFs,
        os: fakeOs,
        sharp: fakeSharp,
        randomHex: () => 'abc123'
      })

      const res = await uut.resolve({ assetPath: '/art/my gif.gif' })

      assert.equal(res.source, 'generated-image')
      assert.equal(res.isTemp, true)
      assert.equal(res.tempDir, path.join('/tmp-test', 'token-tiger-thumbs-abc123'))
      assert.equal(res.filePath, path.join(res.tempDir, 'thumb-my-gif.png'))

      sinon.assert.calledWithExactly(fakeSharp, '/art/my gif.gif', { animated: false, failOn: 'error' })
      sinon.assert.calledOnce(rotate)
      sinon.assert.calledWithExactly(resize, 512, 512, { fit: 'inside', withoutEnlargement: true })
      sinon.assert.calledWithExactly(png, { compressionLevel: 8 })
      sinon.assert.calledWithExactly(toFile, res.filePath)
    })

    it('should clean up temp dir and throw ERR_THUMBNAIL when sharp fails on corrupt image', async () => {
      const fakeFs = { mkdirSync: sandbox.stub(), rmSync: sandbox.stub() }
      const fakeOs = { tmpdir: () => '/tmp-test' }
      const fakeSharp = sandbox.stub().throws(new Error('corrupt png'))

      const uut = new ThumbnailResolver({
        fs: fakeFs,
        os: fakeOs,
        sharp: fakeSharp,
        randomHex: () => 'deadbeef'
      })

      try {
        await uut.resolve({ assetPath: '/art/corrupt.png' })
        assert.fail('expected throw')
      } catch (err) {
        assert.equal(err.code, ERROR_CODES.ERR_THUMBNAIL)
        assert.include(err.message, 'corrupt png')
      }

      sinon.assert.calledWithExactly(
        fakeFs.rmSync,
        path.join('/tmp-test', 'token-tiger-thumbs-deadbeef'),
        { recursive: true, force: true }
      )
    })

    it('should use configured defaultThumbnail fallback for non-image assets', async () => {
      const fakeFs = { existsSync: sandbox.stub().returns(true) }
      const uut = new ThumbnailResolver({
        fs: fakeFs,
        config: { defaultThumbnail: '/brand/env-default.png' }
      })

      const fromFlag = await uut.resolve({
        assetPath: '/docs/report.pdf',
        defaultThumbnail: '/brand/flag-default.png'
      })
      assert.equal(fromFlag.source, 'default-fallback')
      assert.equal(fromFlag.filePath, '/brand/flag-default.png')

      const fromEnv = await uut.resolve({ assetPath: '/docs/report.pdf' })
      assert.equal(fromEnv.source, 'default-fallback')
      assert.equal(fromEnv.filePath, '/brand/env-default.png')
    })

    it('should throw ERR_FILE_NOT_FOUND when configured defaultThumbnail is missing on disk', async () => {
      const fakeFs = { existsSync: sandbox.stub().returns(false) }
      const uut = new ThumbnailResolver({ fs: fakeFs, config: { defaultThumbnail: '' } })

      try {
        await uut.resolve({ assetPath: '/docs/report.pdf', defaultThumbnail: '/missing-default.png' })
        assert.fail('expected throw')
      } catch (err) {
        assert.equal(err.code, ERROR_CODES.ERR_FILE_NOT_FOUND)
      }
    })

    it('should fall back to bundled PNG filetype icon for non-image assets', async () => {
      const uut = new ThumbnailResolver({
        config: { defaultThumbnail: '' },
        thumbnailsDir: '/assets/thumbnails'
      })

      const live = await uut.resolve({ assetPath: '/docs/report.pdf' })
      assert.deepEqual(live, {
        filePath: path.join('/assets/thumbnails', 'pdf.png'),
        displayLabel: '[auto: bundled pdf.png]',
        source: 'bundled-icon',
        isTemp: false,
        tempDir: null
      })

      const dry = await uut.resolve({ assetPath: '/docs/report.pdf', dryRun: true })
      assert.equal(dry.filePath, null)
      assert.equal(dry.displayLabel, '[auto: bundled pdf.png]')
      assert.equal(dry.source, 'bundled-icon')

      const emptyCall = await uut.resolve()
      assert.equal(emptyCall.source, 'bundled-icon')
      assert.include(emptyCall.filePath, 'default.png')
    })
  })

  describe('#cleanup', () => {
    it('should remove only isTemp temp directories and accept single or array inputs', () => {
      const fakeFs = { rmSync: sandbox.stub() }
      const uut = new ThumbnailResolver({ fs: fakeFs })

      uut.cleanup()
      uut.cleanup([
        null,
        { isTemp: false, tempDir: '/keep' },
        { isTemp: true, tempDir: '/tmp/remove-1' }
      ])
      uut.cleanup({ isTemp: true, tempDir: '/tmp/remove-2' })

      sinon.assert.calledTwice(fakeFs.rmSync)
      sinon.assert.calledWithExactly(fakeFs.rmSync.firstCall, '/tmp/remove-1', { recursive: true, force: true })
      sinon.assert.calledWithExactly(fakeFs.rmSync.secondCall, '/tmp/remove-2', { recursive: true, force: true })
    })

    it('should have a default randomHex generator', () => {
      const uut = new ThumbnailResolver()
      assert.match(uut.randomHex(), /^[a-f0-9]{12}$/)
    })
  })
})
