using System;
using System.Collections;

namespace SeaPowerAi.Experiment;

/// <summary>Single-threaded, bounded identity lease for one native transition-list slot; no game references.</summary>
public sealed class ReferenceSlotLease
{
    private readonly IList slots;
    private readonly int index;
    private readonly object original, replacement;
    public bool Active { get; private set; }
    public bool OwnsSlot => Active && index < slots.Count && ReferenceEquals(slots[index], replacement);

    public ReferenceSlotLease(IList slots, int index, object original, object replacement)
    {
        if (slots == null || slots.Count > 64 || index < 0 || index >= slots.Count || original == null || replacement == null ||
            ReferenceEquals(original, replacement) || original.GetType() != replacement.GetType()) throw new ArgumentException("Invalid bounded slot lease");
        this.slots = slots; this.index = index; this.original = original; this.replacement = replacement;
    }

    public void Acquire()
    {
        if (Active) { if (!OwnsSlot) throw new InvalidOperationException("External transition replacement"); return; }
        if (index >= slots.Count || !ReferenceEquals(slots[index], original)) throw new InvalidOperationException("Transition changed before acquisition");
        slots[index] = replacement;
        Active = true;
    }

    public bool Release()
    {
        if (!Active) return true;
        bool owned = OwnsSlot;
        Active = false;
        if (!owned) return false;
        slots[index] = original;
        return true;
    }
}
