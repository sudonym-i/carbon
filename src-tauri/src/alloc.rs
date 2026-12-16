//! Gives big blocks of memory back to macOS as soon as they are freed.
//!
//! The system's allocator keeps them for reuse, and they count as Carbon's:
//! unpacking the Typst compiler (compiler.rs) left 44 MB behind for good.

use std::alloc::{GlobalAlloc, Layout, System};

pub struct ReturnBigBlocks;

/// Rare enough that asking the system for each one costs nothing noticeable.
const BIG: usize = 4 << 20;
/// What mapped memory is aligned to on every Mac, at least.
const PAGE: usize = 4096;

fn is_big(layout: &Layout) -> bool {
  layout.size() >= BIG && layout.align() <= PAGE
}

// SAFETY: big blocks are mappings of their own, others are left to `System`.
// Which of the two a block is depends only on its layout, the same for both
// calls. `realloc` moves a block that becomes the other kind, or is big.
unsafe impl GlobalAlloc for ReturnBigBlocks {
  unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
    if !is_big(&layout) {
      return unsafe { System.alloc(layout) };
    }
    let p = unsafe { libc::mmap(std::ptr::null_mut(), layout.size(), libc::PROT_READ | libc::PROT_WRITE, libc::MAP_PRIVATE | libc::MAP_ANON, -1, 0) };
    if p == libc::MAP_FAILED { std::ptr::null_mut() } else { p.cast() }
  }

  unsafe fn dealloc(&self, p: *mut u8, layout: Layout) {
    if is_big(&layout) {
      unsafe { libc::munmap(p.cast(), layout.size()) };
    } else {
      unsafe { System.dealloc(p, layout) };
    }
  }

  unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
    // New mappings are zeroed already.
    if is_big(&layout) { unsafe { self.alloc(layout) } } else { unsafe { System.alloc_zeroed(layout) } }
  }

  unsafe fn realloc(&self, p: *mut u8, layout: Layout, size: usize) -> *mut u8 {
    // SAFETY: the caller promises `size` is not too large for this alignment.
    let new = unsafe { Layout::from_size_align_unchecked(size, layout.align()) };
    if !is_big(&layout) && !is_big(&new) {
      return unsafe { System.realloc(p, layout, size) };
    }
    let q = unsafe { self.alloc(new) };
    if !q.is_null() {
      unsafe {
        std::ptr::copy_nonoverlapping(p, q, layout.size().min(size));
        self.dealloc(p, layout);
      }
    }
    q
  }
}

#[cfg(test)]
mod tests {
  use super::BIG;

  /// Tests run with this allocator too.
  #[test]
  fn blocks_keep_their_contents_as_they_grow_and_shrink() {
    let mut v: Vec<u8> = Vec::new();
    for i in 0..3 * BIG {
      v.push(i as u8);
    }
    assert!(v.iter().enumerate().all(|(i, b)| *b == i as u8));
    v.truncate(BIG + 1);
    v.shrink_to_fit();
    v.truncate(100);
    v.shrink_to_fit();
    assert!(v.iter().enumerate().all(|(i, b)| *b == i as u8));
    assert!(vec![0u8; 2 * BIG].iter().all(|b| *b == 0));
  }
}
