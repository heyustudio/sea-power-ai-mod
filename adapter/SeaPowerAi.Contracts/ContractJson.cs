using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Xml;

namespace SeaPowerAi.Contracts;

/// <summary>Bounded worker-side JSON codec. Whitelisted DTOs only; no Unity/game calls or private-BCL reflection.</summary>
public static class ContractJson
{
    private sealed class Member
    {
        public PropertyInfo Property = null!;
        public bool Required;
    }
    private static readonly Dictionary<Type, Dictionary<string, Member>> Models = new Dictionary<Type, Dictionary<string, Member>>();
    private static readonly object CacheLock = new object();

    private static Dictionary<string, Member> Model(Type type)
    {
        if (type != typeof(CommandEnvelope) && type != typeof(ObservationEnvelope) && type != typeof(MissionClock) && type != typeof(CommandFeedback) && type != typeof(RouteLandIntersection) && type != typeof(QueuedWaypoint) &&
            type != typeof(ExecutionProfileDeclaration) && type != typeof(GeoPoint) && type != typeof(RelativeWaypoint) && type != typeof(NativeRouteLeg) && type != typeof(NativeWaypointAttack) && type != typeof(OwnUnitObservation) &&
            type != typeof(ContactObservation) && type != typeof(ElectronicWarfareObservation) && type != typeof(ReferenceReach) && type != typeof(NativeSetting) && type != typeof(AutomaticBehavior) &&
            type != typeof(ActionCapability) && type != typeof(OwnedTaskObservation) && type != typeof(ContactClassification) && type != typeof(ObservationInvalidation) &&
            type != typeof(ContactDetails) && type != typeof(ContactDetection) && type != typeof(ContactSignature) && type != typeof(ContactUncertaintyEllipse) && type != typeof(ContactBearingSector) &&
            type != typeof(PlayerObjectives) && type != typeof(PlayerObjective) && type != typeof(MissionBriefing) && type != typeof(RadioIdentificationResult) && type != typeof(ContactReportedMotion) && type != typeof(SharedPositionReport) &&
            type != typeof(MissionAreas) && type != typeof(MissionArea) && type != typeof(OwnUnitIdentity) && type != typeof(SurfaceWeapons) && type != typeof(SurfaceWeapon) &&
            type != typeof(PlatformControls) && type != typeof(PlatformSetting) && type != typeof(MissionReport) &&
            type != typeof(UnitTacticalState) && type != typeof(CourseTerrain) && type != typeof(CoastalShipSelection) && type != typeof(AircraftFuelRange) && type != typeof(OwnWeaponInFlight) && type != typeof(BattlefieldEvent) &&
            type != typeof(NativeEngagementObservation) && type != typeof(NativeAutoEngagementDoctrine) &&
            type != typeof(FormationDetails) && type != typeof(FormationStationOffset) && type != typeof(FormationRouteEffect) &&
            type != typeof(AircraftInventory) && type != typeof(AircraftLoadout) && type != typeof(VerticalPreset) &&
            type != typeof(FlightDeckStatus) && type != typeof(PendingAircraftLaunch) && type != typeof(PendingAircraftGroup) && type != typeof(ReferenceRequest))
            throw new SerializationException("unsupported_contract_type");
        lock (CacheLock)
        {
            if (Models.TryGetValue(type, out Dictionary<string, Member> model)) return model;
            model = new Dictionary<string, Member>(StringComparer.Ordinal);
            foreach (var property in type.GetProperties(BindingFlags.Instance | BindingFlags.Public))
            {
                var member = property.GetCustomAttribute<DataMemberAttribute>();
                if (member != null) model.Add(member.Name ?? property.Name, new Member { Property = property, Required = member.IsRequired });
            }
            Models.Add(type, model);
            return model;
        }
    }
    private static int ByteLimit(Type type) => type == typeof(MissionBriefing) ? 163840 : type == typeof(PlayerObjectives) ? 65536 : type == typeof(ObservationInvalidation) ? 1024 : type == typeof(ObservationEnvelope) ? ContractValidation.MaximumObservationBytes :
        type == typeof(ExecutionProfileDeclaration) ? 65536 : ContractValidation.MaximumCommandBytes;
    // Observation queues include stock waypoints as well as the bounded owned plan.
    // Command admission still applies the stricter per-command waypoint limit.
    private static int ArrayLimit(Type type,bool command) => type == typeof(NativeRouteLeg) || command && type==typeof(GeoPoint) ? ContractValidation.MaximumWaypoints :
        type == typeof(SurfaceWeapon) ? 64 :
        type == typeof(ReferenceReach) ? 4 :
        type == typeof(PlatformSetting) ? 66 :
        type == typeof(PlayerObjective) ? ContractValidation.MaximumPlayerObjectives :
        type == typeof(MissionArea) ? 16 :
        type == typeof(ContactDetection) ? 8 :
        type == typeof(ContactSignature) ? ContractValidation.MaximumContactSignatures :
        type == typeof(OwnedTaskObservation) ? ContractValidation.MaximumOwnedTasksPerUnit :
        type == typeof(ContactObservation) ? ContractValidation.MaximumContacts : 64;

    public static T Decode<T>(byte[] payload) where T : StrictMessage
    {
        Model(typeof(T));
        if (payload == null || payload.Length == 0 || payload.Length > ByteLimit(typeof(T))) throw new SerializationException("payload_limit");
        SingleObject(payload);
        var quotas = new XmlDictionaryReaderQuotas { MaxDepth = 12, MaxArrayLength = 384, MaxStringContentLength = 128,
            MaxNameTableCharCount = 8192, MaxBytesPerRead = 4096 };
        using (var reader = JsonReaderWriterFactory.CreateJsonReader(payload, quotas))
        {
            reader.MoveToContent();
            if (reader.GetAttribute("type") != "object") throw new SerializationException("invalid_root");
            Visit(reader, typeof(T), 0, typeof(T)==typeof(CommandEnvelope));
            if (reader.MoveToContent() != XmlNodeType.None) throw new SerializationException("trailing_json");
        }
        using (var source = new MemoryStream(payload, false))
        {
            var value = (T)Serializer(typeof(T)).ReadObject(source)!;
            // DataContractJsonSerializer allocates an EMPTY ExtensionDataObject even for
            // ordinary valid objects. Structural preflight above proves there are no unknown
            // members, so clear those empty containers, without depending on private BCL fields.
            Walk(value, typeof(T), true, 0, typeof(T)==typeof(CommandEnvelope));
            return value;
        }
    }

    public static byte[] Encode<T>(T value) where T : StrictMessage
    {
        if (value == null) throw new SerializationException("invalid_root");
        Model(typeof(T)); Walk(value, typeof(T), false, 0, typeof(T)==typeof(CommandEnvelope));
        using (var destination = new MemoryStream())
        {
            Serializer(typeof(T)).WriteObject(destination, value);
            if (destination.Length > ByteLimit(typeof(T))) throw new SerializationException("payload_limit");
            return destination.ToArray();
        }
    }
    private static DataContractJsonSerializer Serializer(Type type) => new DataContractJsonSerializer(type,
        // The serializer counts optional members even when absent. Full plots with
        // nested report/signature rows need more slots; the observation byte cap is unchanged.
        new DataContractJsonSerializerSettings { MaxItemsInObjectGraph = type==typeof(ObservationEnvelope) ? 65536 : 16384,
            IgnoreExtensionDataObject = false, EmitTypeInformation = EmitTypeInformation.Never });

    // Framework JSON readers accept extensions such as trailing commas and ignore a second
    // root. Check the complete RFC-8259 syntax first, without creating an object graph.
    private static void SingleObject(byte[] payload)
    {
        try { new UTF8Encoding(false, true).GetCharCount(payload); }
        catch (DecoderFallbackException) { throw new SerializationException("invalid_utf8"); }
        new SyntaxReader(payload).Read();
    }

    private sealed class SyntaxReader
    {
        private readonly byte[] bytes;
        private int index;
        public SyntaxReader(byte[] bytes) { this.bytes = bytes; }
        private void White()
        {
            while (index < bytes.Length && (bytes[index] == 32 || bytes[index] == 9 || bytes[index] == 10 || bytes[index] == 13)) index++;
        }
        private bool Take(byte value)
        {
            White();
            if (index >= bytes.Length || bytes[index] != value) return false;
            index++; return true;
        }
        private void Need(byte value)
        {
            if (!Take(value)) throw new SerializationException("invalid_json_syntax");
        }
        public void Read()
        {
            White();
            if (index >= bytes.Length || bytes[index] != '{') throw new SerializationException("invalid_root");
            Value(0); White();
            if (index != bytes.Length) throw new SerializationException("trailing_json");
        }
        private void String()
        {
            Need((byte)'"');
            while (index < bytes.Length)
            {
                byte value = bytes[index++];
                if (value == '"') return;
                if (value < 32) throw new SerializationException("invalid_json_string");
                if (value != '\\') continue;
                if (index >= bytes.Length) break;
                value = bytes[index++];
                if (value == '"' || value == '\\' || value == '/' || value == 'b' || value == 'f' || value == 'n' || value == 'r' || value == 't') continue;
                if (value != 'u') throw new SerializationException("invalid_json_escape");
                for (int digit = 0; digit < 4; digit++)
                {
                    if (index >= bytes.Length) throw new SerializationException("invalid_json_escape");
                    byte hex = bytes[index++];
                    if (!((hex >= '0' && hex <= '9') || (hex >= 'a' && hex <= 'f') || (hex >= 'A' && hex <= 'F'))) throw new SerializationException("invalid_json_escape");
                }
            }
            throw new SerializationException("unterminated_json_string");
        }
        private void Value(int depth)
        {
            if (depth > 12) throw new SerializationException("depth_limit");
            White();
            if (index >= bytes.Length) throw new SerializationException("missing_json_value");
            byte value = bytes[index];
            if (value == '"') { String(); return; }
            if (value == '{')
            {
                index++;
                if (Take((byte)'}')) return;
                do { String(); Need((byte)':'); Value(depth + 1); } while (Take((byte)','));
                Need((byte)'}'); return;
            }
            if (value == '[')
            {
                index++;
                if (Take((byte)']')) return;
                do { Value(depth + 1); } while (Take((byte)','));
                Need((byte)']'); return;
            }
            int start = index;
            while (index < bytes.Length && bytes[index] != ',' && bytes[index] != '}' && bytes[index] != ']' &&
                   bytes[index] != 32 && bytes[index] != 9 && bytes[index] != 10 && bytes[index] != 13)
            {
                if (index - start >= 128) throw new SerializationException("numeric_token_limit");
                index++;
            }
            string token = Encoding.UTF8.GetString(bytes, start, index - start);
            if (token != "null" && token != "true" && token != "false" && !JsonNumber(token, false)) throw new SerializationException("invalid_json_value");
        }
    }

    private static bool JsonNumber(string text, bool integer)
    {
        int index = 0;
        if (index < text.Length && text[index] == '-') index++;
        if (index == text.Length) return false;
        if (text[index] == '0') index++;
        else
        {
            if (text[index] < '1' || text[index] > '9') return false;
            while (index < text.Length && text[index] >= '0' && text[index] <= '9') index++;
        }
        if (!integer && index < text.Length && text[index] == '.')
        {
            int start = ++index;
            while (index < text.Length && text[index] >= '0' && text[index] <= '9') index++;
            if (index == start) return false;
        }
        if (!integer && index < text.Length && (text[index] == 'e' || text[index] == 'E'))
        {
            index++;
            if (index < text.Length && (text[index] == '+' || text[index] == '-')) index++;
            int start = index;
            while (index < text.Length && text[index] >= '0' && text[index] <= '9') index++;
            if (index == start) return false;
        }
        return index == text.Length;
    }

    private static void Walk(object? value, Type expected, bool clearExtensions, int depth,bool command)
    {
        if (depth > 12) throw new SerializationException("depth_limit");
        if (value == null) return;
        expected = Nullable.GetUnderlyingType(expected) ?? expected;
        if (value is string text) { if (text.Length > 128) throw new SerializationException("string_limit"); return; }
        if (value is double number && (double.IsNaN(number) || double.IsInfinity(number))) throw new SerializationException("invalid_number");
        if (expected.IsPrimitive || expected.IsEnum) return;
        if (expected.IsArray)
        {
            var array = (Array)value; Type element = expected.GetElementType()!;
            if (array.Length > ArrayLimit(element,command)) throw new SerializationException("array_limit");
            foreach (object? item in array) Walk(item, element, clearExtensions, depth + 1,command);
            return;
        }
        var message = (StrictMessage)value;
        if (clearExtensions) message.ExtensionData = null;
        else if (message.ExtensionData != null) throw new SerializationException("unknown_fields");
        foreach (var member in Model(expected).Values) Walk(member.Property.GetValue(value, null), member.Property.PropertyType, clearExtensions, depth + 1,command);
    }

    private static void Visit(XmlDictionaryReader reader, Type expected, int depth,bool command)
    {
        if (depth > 12 || reader.NodeType != XmlNodeType.Element) throw new SerializationException("invalid_json_structure");
        if (reader.GetAttribute("__type") != null) throw new SerializationException("type_annotation_forbidden");
        string actual = reader.GetAttribute("type") ?? "string";
        Type? nullable = Nullable.GetUnderlyingType(expected);
        if (actual == "null")
        {
            if (expected.IsValueType && nullable == null) throw new SerializationException("invalid_null");
            reader.Skip(); return;
        }
        expected = nullable ?? expected;
        if (expected == typeof(string))
        {
            if (actual != "string" || reader.ReadElementContentAsString().Length > 128) throw new SerializationException("invalid_string");
            return;
        }
        if (expected == typeof(bool))
        {
            if (actual != "boolean") throw new SerializationException("invalid_boolean");
            string value = reader.ReadElementContentAsString();
            if (value != "true" && value != "false") throw new SerializationException("invalid_boolean");
            return;
        }
        if (expected.IsEnum || expected == typeof(int) || expected == typeof(long))
        {
            if (actual != "number") throw new SerializationException("invalid_integer");
            string text = reader.ReadElementContentAsString();
            long value;
            if (!JsonNumber(text, true) || !long.TryParse(text, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out value) ||
                (expected != typeof(long) && (value < int.MinValue || value > int.MaxValue))) throw new SerializationException("invalid_integer");
            return;
        }
        if (expected == typeof(double))
        {
            if (actual != "number") throw new SerializationException("invalid_number");
            string text = reader.ReadElementContentAsString();
            double value;
            if (!JsonNumber(text, false) || !double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value) ||
                double.IsNaN(value) || double.IsInfinity(value)) throw new SerializationException("invalid_number");
            return;
        }
        if (expected.IsArray)
        {
            if (actual != "array") throw new SerializationException("invalid_array");
            Type element = expected.GetElementType()!; int count = 0;
            bool empty = reader.IsEmptyElement; reader.ReadStartElement();
            if (empty) return;
            while (reader.MoveToContent() == XmlNodeType.Element)
            {
                if (++count > ArrayLimit(element,command)) throw new SerializationException("array_limit");
                Visit(reader, element, depth + 1,command);
            }
            reader.ReadEndElement(); return;
        }
        if (actual != "object") throw new SerializationException("invalid_object");
        var model = Model(expected); var seen = new HashSet<string>(StringComparer.Ordinal);
        bool emptyObject = reader.IsEmptyElement; reader.ReadStartElement();
        if (!emptyObject)
        {
            while (reader.MoveToContent() == XmlNodeType.Element)
            {
                string key = reader.GetAttribute("item") ?? reader.LocalName;
                Member member;
                if (!seen.Add(key) || !model.TryGetValue(key, out member)) throw new SerializationException("unknown_or_duplicate_field");
                Visit(reader, member.Property.PropertyType, depth + 1,command);
            }
            reader.ReadEndElement();
        }
        foreach (var item in model)
            if (item.Value.Required && !seen.Contains(item.Key)) throw new SerializationException("missing_required_field");
    }
}
