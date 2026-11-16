using System;
using SeaPowerAi.Experiment;

static void Require(bool condition, string message)
{
    if (!condition) throw new Exception(message);
}

int writes = 0;
bool flag = false;
var lease = new FlagLease(() => flag, value => { flag = value; writes++; });
Require(lease.Release() && writes == 0, "Inactive release must be a no-op");
lease.Acquire();
Require(flag && lease.Active && !lease.Original && writes == 1, "Acquire captures false and enables once");
lease.Acquire();
Require(writes == 1, "Acquire must be idempotent");
Require(lease.Release() && !flag && !lease.Active, "Release restores false");
lease.Release();
Require(writes == 2, "Repeated release must not write");
flag = true;
lease.Acquire();
Require(lease.Original && lease.Release() && flag, "Existing true value must remain true");
flag = false;
lease.Acquire();
flag = false; // Another controller/user changed the leased value.
int before = writes;
Require(!lease.Release() && !flag && writes == before, "External changes must not be overwritten");
var broken = new FlagLease(() => false, _ => throw new InvalidOperationException("synthetic setter failure"));
try { broken.Acquire(); throw new Exception("Expected synthetic setter failure"); }
catch (InvalidOperationException) { Require(!broken.Active, "Failed acquire cannot claim ownership"); }
Console.WriteLine("FlagLease offline invariants passed (no game or proprietary references).");
SeaPowerAi.Experiment.Tests.ContractChecks.Run();
var original = new object();
var replacement = new object();
var external = new object();
var slots = new System.Collections.ArrayList { original };
var slot = new ReferenceSlotLease(slots, 0, original, replacement);
Require(slot.Release() && ReferenceEquals(slots[0], original), "Inactive slot release is a no-op");
slot.Acquire();
Require(slot.Active && slot.OwnsSlot && ReferenceEquals(slots[0], replacement), "Acquire only the exact original slot");
slot.Acquire();
Require(slot.Release() && !slot.Active && ReferenceEquals(slots[0], original), "Idempotent acquire and original restoration");
slot.Acquire(); slots[0] = external;
Require(!slot.Release() && ReferenceEquals(slots[0], external), "Never overwrite an external transition replacement");
try { slot.Acquire(); throw new Exception("Expected pre-acquisition conflict"); }
catch (InvalidOperationException) { }
slots[0] = original; slot.Acquire(); slots.Clear();
Require(!slot.Release() && !slot.Active, "Removed transition list entry fails closed without indexing it");
Console.WriteLine("ReferenceSlotLease offline identity/conflict/lifecycle invariants passed (no game).");
foreach (string state in new[] {"Default", "SelectMovementType", "Sprint", "Drift"})
{
    Require(NativeTransitPolicy.Compatible("SubmarineStates." + state, false, true), "Audited transit controller is compatible only with own route");
    Require(!NativeTransitPolicy.Compatible("SubmarineStates." + state, true, true), "External/guidance course has precedence");
    Require(!NativeTransitPolicy.Compatible("SubmarineStates." + state, false, false), "Different command position fails closed");
}
foreach (string state in new[] {"ClassifyContact", "TorpedoEvasion", "EmergencySurface", "GuidingMissiles", "PlayerOverride", "Unknown"})
    Require(!NativeTransitPolicy.Compatible("SubmarineStates." + state, false, true), "Non-route/unknown controller interrupts rather than being overridden");
Console.WriteLine("NativeTransitPolicy offline route/override/mismatch invariants passed (not native runtime proof).");
SeaPowerAi.Experiment.Tests.OperationMetricsChecks.Run();
SeaPowerAi.Experiment.Tests.AllocationConformanceChecks.Run();
if (args.Length != 0)
{
    if (args.Length != 1) throw new ArgumentException("Unknown offline test option");
    if (args[0] == "--operation-metrics-fixture") Console.WriteLine(SeaPowerAi.Experiment.Tests.OperationMetricsChecks.AuthoredFixtureJson());
    else if (args[0] == "--allocation-conformance-fixture") Console.WriteLine(SeaPowerAi.Experiment.Tests.AllocationConformanceChecks.AuthoredUnavailableFixtureJson());
    else throw new ArgumentException("Unknown offline test option");
}
