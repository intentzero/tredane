import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PhotoCrop, cropPhoto } from './PhotoCrop'

function loadImage(img: HTMLImageElement, w: number, h: number) {
  Object.defineProperty(img, 'naturalWidth', { value: w, configurable: true })
  Object.defineProperty(img, 'naturalHeight', { value: h, configurable: true })
  fireEvent.load(img)
}

describe('PhotoCrop (DEC-349)', () => {
  it('teclado e barra de zoom mudam o enquadramento', () => {
    const onFrame = vi.fn()
    const { container } = render(<PhotoCrop src="blob:teste" onFrame={onFrame} />)
    loadImage(container.querySelector('img')!, 1200, 800)
    const box = screen.getByRole('group', { name: 'Posição da foto no círculo' })
    const start = onFrame.mock.lastCall![0]
    fireEvent.keyDown(box, { key: 'ArrowLeft' })
    expect(onFrame.mock.lastCall![0].x).toBe(start.x + 8)
    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '2' } })
    expect(onFrame.mock.lastCall![0].zoom).toBe(2)
  })

  it('arrastar com o dedo move a foto', () => {
    const onFrame = vi.fn()
    const { container } = render(<PhotoCrop src="blob:teste" onFrame={onFrame} />)
    loadImage(container.querySelector('img')!, 1200, 800)
    const box = screen.getByRole('group', { name: 'Posição da foto no círculo' })
    const start = onFrame.mock.lastCall![0]
    fireEvent.pointerDown(box, { pointerId: 1, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(box, { pointerId: 1, clientX: 70, clientY: 100 })
    fireEvent.pointerUp(box, { pointerId: 1 })
    expect(onFrame.mock.lastCall![0].x).toBe(start.x - 30)
  })

  it('sem enquadramento ou sem canvas, envia a foto original', async () => {
    const original = new Blob(['x'], { type: 'image/png' })
    expect(await cropPhoto(original, 'blob:teste', null)).toBe(original)
    expect(
      await cropPhoto(original, 'blob:teste', { view: 240, width: 10, height: 10, zoom: 1, x: 0, y: 0 }),
    ).toBe(original)
  })
})
